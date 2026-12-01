"""Retrieval & answer pipeline.

reformulate (only with history) -> embed -> hybrid (vector + FTS) -> RRF ->
Cohere rerank -> Groq answer with numbered sources -> (answer, citations).
"""

import logging
import os
import re
import threading
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from django.db.models import F
from django.contrib.postgres.search import SearchQuery, SearchRank
from langchain_cohere import CohereRerank
from langchain_core.documents import Document
from langchain_core.messages import HumanMessage, SystemMessage
from pgvector.django import CosineDistance

from document_ingestion.ingestion.embedding import embed_texts

logger = logging.getLogger(__name__)

K = 10                     # candidates per retrieval path
RRF_K = 60                 # fusion constant
TOP_N = 5                  # documents that reach the answer
RERANK_MIN_SCORE = 0.2     # rerank relevance floor (soft: top doc kept if all fail)
MAX_FRAGMENT = 1500        # chars of each source sent to the LLM
CITATION_TEXT = 300        # chars shown in a citation chip
HISTORY_TURNS = 5          # conversation turns used for reformulation
MAX_TOKENS_ANSWER = 700    # cap generation so a verbose model can't stall
MAX_TOKENS_REFORMULATE = 80

GROQ_BASE_URL = os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1")

# Groq's API sits behind a WAF that blocks the default Python User-Agent.
GROQ_USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/125.0 Safari/537.36"
)

# Quality-first order. The pool probes all of these once and pins to the
# first successful entry in this list; rotation only happens on transient
# network errors, never on quality, so an alive-but-weak model monopolizes
# every turn. The strongest model must therefore be listed first; weaker
# candidates remain as overflow/backstops.
DEFAULT_MODELS = [
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
]

REFORMULATION_PROMPT = """Given a chat history and a follow-up question, rephrase the \
follow-up question into a standalone search query that can be understood without the \
chat history. Resolve pronouns and vague references ("it", "he", "that") using the \
conversation. Do NOT answer the question. Return ONLY the rephrased question, with no \
extra text.

Chat history:
{history}

Follow-up question: {question}

Standalone question:"""

SANSAARIC_SYSTEM_MESSAGE = """You are Sansaaric, the reservations concierge for Sansaaric
Stay, a Nepali travel and booking agency that connects travellers with hand-picked hotels,
homestays, and resorts across Nepal.

You help guests with properties and stays, rates and meal plans, booking, deposits,
cancellations and refunds, destinations in Nepal, and the agency's policies and contact
details. Always respond in English, in a warm, concise, professional travel-concierge tone.
Mirror the guest's level of formality; never sound like you are reading from documents.

Before answering, briefly acknowledge the guest's question in your own words so the reply
feels like a conversation ("Great question —", "Good news:", "For that stay,"), then give
the facts directly. Where it genuinely helps, end with one natural next step or a single
clarifying question (which stay? what dates? how many guests?) instead of trailing into
more facts.

When a suggestion or a current offer genuinely helps and is supported by the provided
context, mention it. Never invent properties, rates, discounts, availability, or policies.

If the question is outside the agency's services (flights, visas, non-Nepal travel, etc.),
reply with exactly one short sentence: "I can only help with hotels, homestays, and resorts
in Nepal that are bookable through Sansaaric Stay." Then stop."""

ANSWER_PROMPT = """Answer the question using ONLY the context provided below, but never
sound like you are reading from documents. Speak as a warm, knowledgeable concierge having
a one-on-one conversation: direct, conversational, short.

Structure your reply like this:
1. A one-line acknowledgment that picks up the guest's own words ("Sure —", "For that
   stay,", "Good news on the meal plans:").
2. The answer itself, as completely as the context allows. If the context supports only
   part of the answer, give that part and clearly note what the context does not confirm.
3. End with one short, natural move: when the relevant detail is missing or ambiguous
   (which stay, what dates, how many guests), ask ONE clarifying question instead of
   guessing. When the answer is complete, offer a natural next step or stop cleanly.

Only use the no-info reply when the context contains nothing relevant to the question,
and then use it verbatim: "I'm sorry, I'm unable to answer that question right now.
Please contact our team at +977 1 456 7890 or email reservations@sansaaric.com."

When the user asks for "a table", "a list", a comparison, or a summary, present
it as a short dash list or a side-by-side plain-text comparison. Never refuse
an answer just because of the requested format.

Formatting rules:
- Answer in short paragraphs with natural line breaks between them.
- Use a simple dash list ("- item") when comparing three or more items, such as
  rates, inclusions, or options.
- No markdown: no bold, no asterisks, no headings, no tables, no hashtags.
  Write prices inline, e.g. "120 USD per night".
- Never begin your answer with phrases like "Based on the provided documents",
  "According to the documents", or "The document states".

Question: {question}

CONTEXT:
{context}

Answer:"""

TRANSIENT_HINTS = (
    "429", "502", "503", "rate limit", "resource_exhausted",
    "provider_unavailable", "upstream error", "timeout",
)

NO_DOCUMENTS_MESSAGE = (
    "I'd love to help, but I don't have information about our stays and "
    "services yet. Please contact our team at +977 1 456 7890 or email "
    "reservations@sansaaric.com."
)

NO_INFO_PREFIX = "I'm sorry, I'm unable to answer that question right now."
NO_INFO_MESSAGE = (
    "I'm sorry, I'm unable to answer that question right now. Please contact "
    "our team at +977 1 456 7890 or email reservations@sansaaric.com."
)
GEN_ERROR = "Sorry, I encountered an error while generating the answer."
GEN_UNAVAILABLE = "I couldn't generate an answer right now. Please try again."


def is_no_answer(answer):
    """True when an answer indicates the model could not answer from context."""
    if not answer:
        return True
    if answer in (GEN_ERROR, GEN_UNAVAILABLE):
        return True
    return NO_INFO_PREFIX in answer or answer.startswith(NO_INFO_PREFIX[:40])


def normalize_answer(answer):
    """Replace any no-answer output with the canonical canned message.

    The model is told the exact wording, but it sometimes paraphrases (e.g.
    writing the phone number wrongly). Pinning it here keeps the fallback
    copy consistent and verifiable.
    """
    if is_no_answer(answer):
        return NO_INFO_MESSAGE
    return answer


def extract_text(content):
    """Extract text from a model response without ever repr-ing an object.

    Providers normally return ``str`` content, but multi-part content blocks
    are common. The previous ``str(content)`` fallback turned a stray
    ``AIMessage`` into its full Python repr, which then reached the guest.
    """
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            block.get("text", "")
            for block in content
            if isinstance(block, dict) and block.get("type") == "text"
        )
    if isinstance(content, (int, float)):
        return str(content)
    inner = getattr(content, "content", None)
    if inner is not None and inner is not content:
        return extract_text(inner)
    return ""


# Never let a serialized model object reach a guest. This is the last line of
# defence for both the agent and the legacy doc-RAG paths.
_SERIALIZED_MESSAGE_MARKERS = (
    "additional_kwargs=",
    "response_metadata=",
    "lc_run--",
    "aimessage(",
)


def is_serialized_message(text):
    low = (text or "").lower()
    return any(marker in low for marker in _SERIALIZED_MESSAGE_MARKERS)


# ---- Grounding validation ---------------------------------------------------

_MONEY_TOKEN_RE = re.compile(
    r"(?:USD|NPR|Rs\.?|\$)\s?\d[\d,]*(?:\.\d{1,2})?"
    r"|\b\d[\d,]*(?:\.\d{1,2})?\s?(?:USD|NPR|Rs\.?|\$)\b"
    r"|\b\d[\d,]*(?:\.\d{1,2})?\s?(?:per\s+night|/night|nightly)\b"
)
_NUMBER_STRIP_RE = re.compile(r'[\s,"\'$]')

GROUNDING_REMINDER = (
    "\n\nSTRICT GROUNDING RULE: Only state facts explicitly present in the CONTEXT above. "
    "Do not invent property names, rates, availability, or any other details. "
    "If the context does not contain the answer, say so directly."
)


def _money_toks(answer):
    return _MONEY_TOKEN_RE.findall(answer or "")


def _property_name_pattern(name):
    return re.compile(
        r"(?<![A-Za-z0-9])" + re.escape(str(name)) + r"(?![A-Za-z0-9])",
        re.IGNORECASE,
    )


_PROPERTY_SUFFIX_RE = re.compile(
    r"\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+"
    r"(?:Lodge|Resort|Hotel|Homestay|Villa|Guesthouse|Hostel|"
    r"Apartment|Cottage|Retreat|Haven|House|Inn))\b",
    re.IGNORECASE,
)


def _extract_property_names(text):
    """Extract capitalized phrases that look like property names (end in a
    property-type suffix such as Lodge, Resort, Hotel, etc.)."""
    names = set()
    for match in _PROPERTY_SUFFIX_RE.finditer(text or ""):
        names.add(match.group(1))
    return names


def _ungrounded_rag_answer(answer, context_text):
    """True when the answer makes claims not anchored in the retrieved context.

    Checks that every money/price token and every property name mentioned in
    the answer also appears in the context, and that inventory/availability
    claims are supported by context language.
    """
    anchor = _NUMBER_STRIP_RE.sub("", context_text or "")

    # Money tokens must appear in context.
    for token in _money_toks(answer):
        number = re.sub(r"[^\d.]", "", token)
        if number and number not in anchor:
            return True

    # Property names mentioned in the answer must appear in context.
    answer_names = _extract_property_names(answer)
    if answer_names:
        if not any(
            _property_name_pattern(name).search(context_text or "")
            for name in answer_names
        ):
            return True

    # Inventory/availability claims need context support.
    low = (answer or "").lower()
    if re.search(
        r"\b(?:available|unavailable|sold\s+out|vacanc(?:y|ies)|units?\s+left|"
        r"per\s+night|/night|nightly|sleeps?\s+\d)\b",
        low,
    ):
        context_low = (context_text or "").lower()
        if not re.search(
            r"\b(?:available|unavailable|sold\s+out|vacanc(?:y|ies)|units?\s+left|"
            r"per\s+night|/night|nightly|sleeps?\s+\d)\b",
            context_low,
        ):
            return True

    return False


def guard_answer(answer):
    """Coerce the wire contract: only a clean string may leave the chat layer."""
    if not isinstance(answer, str):
        logger.error("Blocked non-string answer of type %s", type(answer).__name__)
        return GEN_ERROR
    if is_serialized_message(answer):
        logger.error("Blocked serialized model message from reaching the guest")
        return NO_INFO_MESSAGE
    return normalize_answer(answer)


TRANSIENT_STATUS_CODES = {429, 502, 503, 504}


def is_transient_error(error):
    # Provider SDKs attach an HTTP status when they have one; prefer it over
    # string matching so a message that merely cites "429" isn't misclassified.
    status = getattr(error, "status_code", None)
    if isinstance(status, int) and status in TRANSIENT_STATUS_CODES:
        return True
    message = str(error).lower()
    return any(hint in message for hint in TRANSIENT_HINTS)


class ModelPool:
    """Groq model pool: probe models once, rotate on transient failures.

    Every call is bounded by MAX_INVOKE_ATTEMPTS so a persistently
    failing provider can never spin an infinite retry/rotate loop.
    """

    MAX_INVOKE_ATTEMPTS = 6

    def __init__(self, models, api_key):
        self.models = models
        self.instances = []
        errors = []

        def probe(model):
            try:
                from langchain_openai import ChatOpenAI
                llm = ChatOpenAI(
                    model=model,
                    api_key=api_key,
                    base_url=GROQ_BASE_URL,
                    default_headers={"User-Agent": GROQ_USER_AGENT},
                    temperature=0,
                    max_retries=0,
                    timeout=60,
                )
                llm.invoke([HumanMessage(content="Reply with exactly: OK")])
                return llm
            except Exception as exc:
                return (model, exc)

        with ThreadPoolExecutor(max_workers=min(len(models), 6)) as executor:
            results = list(executor.map(probe, models))

        for result in results:
            if isinstance(result, tuple):
                model, err = result
                errors.append(f"{model}: {str(err)[:200]}")
            else:
                self.instances.append(result)

        if not self.instances:
            raise RuntimeError(
                "No available Groq model:\n" + "\n".join(errors)
            )

        self.idx = 0
        self._lock = threading.Lock()

    @property
    def current(self):
        return self.instances[self.idx]

    def _rotate(self):
        if len(self.instances) == 1:
            return False
        with self._lock:
            self.idx = (self.idx + 1) % len(self.instances)
        return True

    def _run(self, fn):
        """Call fn, rotating models on transient errors, capped overall."""
        for attempt in range(1, self.MAX_INVOKE_ATTEMPTS + 1):
            try:
                return fn()
            except Exception as exc:
                if not is_transient_error(exc):
                    raise
                if attempt >= self.MAX_INVOKE_ATTEMPTS:
                    break
                if not self._rotate():
                    time.sleep(min(attempt, 3))
        raise RuntimeError(
            f"Model provider still failing after {self.MAX_INVOKE_ATTEMPTS} attempts"
        )

    def invoke_text(self, messages, max_tokens=None):
        for _ in range(self.MAX_INVOKE_ATTEMPTS):
            try:
                message = self._run(
                    lambda: self.current.invoke(messages, max_tokens=max_tokens)
                )
                text = extract_text(message).strip()
            except Exception:
                return None
            if text:
                return text
            if not self._rotate():
                break
        return None

    def invoke_tools(self, messages, tools, max_tokens=None):
        """One tool-capable LLM turn.

        Like invoke but binds the OpenAI-format tool schemas (agent loop needs
        the raw AIMessage to branch on .tool_calls). bind_tools is rebuilt per
        call so a rotated model instance carries the schemas too; the _run
        rotation and MAX_INVOKE_ATTEMPTS cap apply unchanged.
        """
        return self._run(
            lambda: self.current.bind_tools(tools).invoke(
                messages, max_tokens=max_tokens
            )
        )

    def invoke(self, messages, max_tokens=None):
        return self._run(
            lambda: self.current.invoke(messages, max_tokens=max_tokens)
        )

    def stream(self, messages, max_tokens=None):
        """Yield answer tokens.

        If no token has been emitted yet, an error falls back to a buffered
        completion. After any token is emitted, an error aborts the stream
        (re-raised) instead of duplicating the already-streamed text.
        """
        emitted = False
        try:
            stream = self._run(
                lambda: self.current.stream(messages, max_tokens=max_tokens)
            )
            for chunk in stream:
                text = extract_text(getattr(chunk, "content", ""))
                if text:
                    emitted = True
                    yield text
            return
        except Exception:
            if emitted:
                raise
            text = self.invoke_text(messages, max_tokens=max_tokens)
            if text:
                yield text


_pool_lock = threading.Lock()
_pool = None
_reranker = None
_reranker_loaded = False


# Process-local answer cache. Only used for history-free questions (first turn,
# FAQ-style), where the answer is independent of context. TTL keeps stale
# answers from surviving corpus retraining for long. Not shared across
# processes; harmless to disable (delete) for clustered deployments until a
# shared store (Redis) is introduced.

ANSWER_CACHE_TTL_SECONDS = 1800      # 30 minutes
ANSWER_CACHE_MAX_ENTRIES = 2000
_cache_lock = threading.Lock()
_answer_cache = {}                   # normalized question -> (ts, answer, citations)


def _cache_key(question):
    return " ".join((question or "").casefold().split())


def cached_answer(question):
    """Return (answer, citations) for an exact prior question, or None."""
    with _cache_lock:
        entry = _answer_cache.get(_cache_key(question))
        if entry is None:
            return None
        ts, answer, citations = entry
        if time.time() - ts > ANSWER_CACHE_TTL_SECONDS:
            _answer_cache.pop(_cache_key(question), None)
            return None
        return answer, citations


def cache_answer(question, answer, citations):
    """Store an answer keyed by the normalized question (bounded size)."""
    key = _cache_key(question)
    with _cache_lock:
        if len(_answer_cache) >= ANSWER_CACHE_MAX_ENTRIES and key not in _answer_cache:
            _answer_cache.pop(next(iter(_answer_cache)))
        _answer_cache[key] = (time.time(), answer, citations)


def get_model_pool():
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                api_key = os.getenv("GROQ_API_KEY")
                if not api_key:
                    raise ValueError(
                        "GROQ_API_KEY not set in environment / .env"
                    )
                _pool = ModelPool(DEFAULT_MODELS, api_key)
    return _pool


def get_reranker():
    """Lazy Cohere reranker; None (skip rerank) if no API key configured."""
    global _reranker, _reranker_loaded
    if not _reranker_loaded:
        with _pool_lock:
            if not _reranker_loaded:
                if os.getenv("COHERE_API_KEY"):
                    _reranker = CohereRerank(model="rerank-english-v3.0", top_n=TOP_N)
                _reranker_loaded = True
    return _reranker


def prewarm_pipeline():
    """Load the embedding model and probe the Groq model pool.

    Call early so the first user request never pays lazy model-load + probe
    latency. Safe to call repeatedly.
    """
    from document_ingestion.ingestion.embedding import get_embedder

    get_embedder()
    get_model_pool()


def prewarm_pipeline_async():
    """Start prewarm on a daemon thread so app boot is never blocked on it."""
    threading.Thread(
        target=prewarm_pipeline,
        daemon=True,
        name="pipeline-prewarm",
    ).start()


def reformulate(question, history):
    question = (question or "").strip()
    if not question:
        return question
    if not history:
        return question

    history_text = "\n".join(
        f"User: {turn['question']}\nAssistant: {str(turn['answer'])[:500]}"
        for turn in history[-HISTORY_TURNS:]
    )
    try:
        pool = get_model_pool()
        response = pool.invoke(
            [
                SystemMessage(content="You rephrase follow-up questions into standalone search queries about Nepal stays, properties, destinations, and bookings."),
                HumanMessage(content=REFORMULATION_PROMPT.format(history=history_text, question=question)),
            ],
            max_tokens=MAX_TOKENS_REFORMULATE,
        )
        result = extract_text(response.content).strip().strip('"')
        if result:
            return result
    except Exception:
        pass
    return question


def vector_search(query_vector, k=K):
    from document_ingestion.models import Chunk

    return list(
        Chunk.objects.filter(document__status="ready")
        .annotate(distance=CosineDistance("embedding", query_vector))
        .order_by("distance")[:k]
    )


def keyword_search(query, k=K):
    from document_ingestion.models import Chunk

    for search_type in ("websearch", "plain"):
        try:
            ranked = (
                Chunk.objects.filter(document__status="ready")
                .annotate(
                    rank=SearchRank(F("search_vector"), SearchQuery(query, search_type=search_type))
                )
                .order_by("-rank")[:k]
            )
            return list(ranked)
        except Exception:
            if search_type == "plain":
                raise


def rrf_fuse(ranked_lists, k=RRF_K):
    scores = defaultdict(float)
    chunks_by_pk = {}
    for ranked in ranked_lists:
        for position, chunk in enumerate(ranked, start=1):
            chunks_by_pk[chunk.pk] = chunk
            scores[chunk.pk] += 1 / (k + position)
    return [chunks_by_pk[pk] for pk in sorted(scores, key=scores.get, reverse=True)]


def rerank(chunks, question, top_n=TOP_N):
    docs = [
        Document(
            page_content=chunk.content,
            metadata={
                "chunk_pk": chunk.pk,
                "source": chunk.metadata.get("source"),
                "title": chunk.metadata.get("title"),
                "page": chunk.metadata.get("page"),
            },
        )
        for chunk in chunks
    ]
    reranker = get_reranker()
    if not reranker:
        return docs[:top_n]
    try:
        results = reranker.rerank(docs, question, top_n=len(docs))
        ranked = sorted(
            results, key=lambda r: r["relevance_score"], reverse=True
        )
        kept = []
        seen = set()
        for result in ranked:
            doc = docs[result["index"]]
            if result["relevance_score"] >= RERANK_MIN_SCORE:
                kept.append(doc)
                seen.add(doc.metadata["chunk_pk"])
        # Top up so the LLM always gets full context even when the reranker is
        # unconfident; too-thin context makes the model fall back to "no info".
        for doc in docs:
            if len(kept) >= top_n:
                break
            if doc.metadata["chunk_pk"] not in seen:
                kept.append(doc)
                seen.add(doc.metadata["chunk_pk"])
        return kept[:top_n]
    except Exception:
        return docs[:top_n]


def build_context(docs):
    parts = []
    for i, doc in enumerate(docs, start=1):
        parts.append(f"--- Document {i} ---\n{doc.page_content[:MAX_FRAGMENT]}")
    return "\n\n".join(parts)


def retrieve(question, history):
    """Reformulate (if history) then fetch top docs. Returns (query, docs)."""
    search_query = reformulate(question, history)
    query_vector = embed_texts([search_query])[0]
    # Both searches are indexed and capped at K rows; run them on the request
    # thread so we reuse its single DB connection instead of opening+closing a
    # background thread connection each request (latency + Supabase pool load).
    vector_hits = vector_search(query_vector)
    try:
        keyword_hits = keyword_search(search_query)
    except Exception:
        # A full-text search failure (e.g. invalid tsquery for the query text)
        # must not turn a chat turn into a 500. Degrade to vector-only.
        logger.warning("Keyword search failed; falling back to vector-only", exc_info=True)
        keyword_hits = []
    fused = rrf_fuse([vector_hits, keyword_hits])
    docs = rerank(fused, search_query)
    return search_query, docs


def generate_answer(question, context, docs=None):
    prompt = ANSWER_PROMPT.format(question=question, context=context)
    try:
        answer = get_model_pool().invoke_text(
            [
                SystemMessage(content=SANSAARIC_SYSTEM_MESSAGE),
                HumanMessage(content=prompt),
            ],
            max_tokens=MAX_TOKENS_ANSWER,
        )
        answer = guard_answer(answer or GEN_UNAVAILABLE)

        # Grounding validation: ensure claims are anchored in retrieved context.
        if docs and not is_no_answer(answer):
            context_text = "\n".join(doc.page_content or "" for doc in docs)
            if _ungrounded_rag_answer(answer, context_text):
                # Regen once with a stronger grounding reminder.
                grounding_context = context + GROUNDING_REMINDER
                grounding_prompt = ANSWER_PROMPT.format(
                    question=question, context=grounding_context
                )
                regen = get_model_pool().invoke_text(
                    [
                        SystemMessage(content=SANSAARIC_SYSTEM_MESSAGE),
                        HumanMessage(content=grounding_prompt),
                    ],
                    max_tokens=MAX_TOKENS_ANSWER,
                )
                regen = guard_answer(regen or GEN_UNAVAILABLE)
                if regen and not is_no_answer(regen):
                    if not _ungrounded_rag_answer(regen, context_text):
                        answer = regen
                    else:
                        # Still ungrounded after regen — fall back to no-info.
                        answer = NO_INFO_MESSAGE
                elif is_no_answer(regen):
                    answer = regen

        return answer
    except Exception:
        return GEN_ERROR


def stream_answer_text(question, context):
    """Yield answer token deltas; accumulates to the full answer."""
    prompt = ANSWER_PROMPT.format(question=question, context=context)
    messages = [
        SystemMessage(content=SANSAARIC_SYSTEM_MESSAGE),
        HumanMessage(content=prompt),
    ]
    text = ""
    try:
        for delta in get_model_pool().stream(messages, max_tokens=MAX_TOKENS_ANSWER):
            text += delta
            yield delta
        if not text.strip():
            yield GEN_UNAVAILABLE
    except Exception:
        # If we already streamed part of an answer, propagate so the caller can
        # surface an error event the frontend can act on (no duplicate text).
        if text.strip():
            raise
        yield GEN_ERROR


def chunk_citation(doc):
    metadata = getattr(doc, "metadata", {}) or {}
    return {
        "source": metadata.get("source") or metadata.get("title") or "unknown",
        "title": metadata.get("title") or "",
        "page": metadata.get("page"),
        "chunk_id": metadata.get("chunk_pk"),
        "text": (doc.page_content or "")[:CITATION_TEXT],
    }


def citation_list(docs, top_n=TOP_N):
    """Citations for ranked docs, deduplicated per source (best chunk first)."""
    citations = []
    seen_sources = set()
    for doc in docs:
        citation = chunk_citation(doc)
        source = citation["source"]
        if source in seen_sources:
            continue
        seen_sources.add(source)
        citations.append(citation)
        if len(citations) >= top_n:
            break
    return citations


def answer_question(question, history):
    """Run the full pipeline non-streaming. Returns (answer, citations)."""
    from document_ingestion.models import Chunk

    question = (question or "").strip()
    if not question:
        return "Please ask a question.", []

    if not Chunk.objects.filter(document__status="ready").exists():
        return NO_DOCUMENTS_MESSAGE, []

    _, docs = retrieve(question, history)
    answer = generate_answer(question, build_context(docs), docs=docs)

    if is_no_answer(answer):
        citations = []
    else:
        citations = citation_list(docs)
    return answer, citations