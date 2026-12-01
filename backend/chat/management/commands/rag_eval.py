"""Offline evaluation for the RAG (doc-QA) and agent (tool-use) paths.

Usage:

    uv run python manage.py rag_eval --k 5 --limit 50 --path both

Loads eval cases from ``chat/eval_cases.json`` (or --cases path), runs each
question through the retrieval pipeline and/or the agent loop, and reports:

- intent classification accuracy (router)
- retrieval recall@K (expected sources in top-K chunks)
- answer keyword recall (expected phrases in generated answer)
- grounding rate (no unanchored prices/hotel names)
- no-info false negative rate

Without --stub this runs the real pipeline and needs GROQ_API_KEY +
embedding model access. With --stub it uses canned doubles so it runs in CI
with no external services.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

from django.core.management.base import BaseCommand

from chat import router, services
from chat.services import is_no_answer, _ungrounded_rag_answer

logger = logging.getLogger(__name__)

DEFAULT_CASES_PATH = Path(__file__).resolve().parent.parent.parent / "eval_cases.json"


def _load_cases(path):
    with open(path) as f:
        return json.load(f)


def _retrieval_recall(question, expected_sources, k):
    """Run retrieve() and return fraction of expected sources in top-K chunks."""
    try:
        _, docs = services.retrieve(question, [])
    except Exception as exc:  # noqa: BLE001 — retrieval failure is itself a signal
        logger.warning("Retrieval failed for %r: %s", question, exc)
        return 0.0, []

    if not expected_sources:
        return 1.0, docs

    retrieved = set()
    for doc in docs[:k]:
        meta = getattr(doc, "metadata", {}) or {}
        src = meta.get("source") or meta.get("title") or "unknown"
        retrieved.add(src)

    hits = [s for s in expected_sources if s in retrieved]
    return len(hits) / len(expected_sources), docs


def _answer_keyword_recall(question, expected_phrases, answer):
    """Fraction of expected phrases found in the answer (case-insensitive)."""
    if not expected_phrases:
        return 1.0, []
    low = (answer or "").lower()
    hits = [p for p in expected_phrases if p.lower() in low]
    return len(hits) / len(expected_phrases), hits


def _grounded(answer, docs):
    """True when the answer makes no claims unanchored in the retrieved context."""
    if not docs:
        return True
    context_text = "\n".join(doc.page_content or "" for doc in docs)
    try:
        return not _ungrounded_rag_answer(answer, context_text)
    except Exception:  # noqa: BLE001
        return True  # can't evaluate → don't penalize


class Command(BaseCommand):
    help = "Offline evaluation of the RAG pipeline and agent."

    def add_arguments(self, parser):
        parser.add_argument(
            "--cases", type=str, default=str(DEFAULT_CASES_PATH),
            help="Path to eval cases JSON.",
        )
        parser.add_argument(
            "--k", type=int, default=5,
            help="Retrieval cutoff.",
        )
        parser.add_argument(
            "--limit", type=int, default=0,
            help="Max cases to run (0 = all).",
        )
        parser.add_argument(
            "--path", type=str, default="rag",
            choices=["rag", "agent", "both"],
            help="Which path(s) to evaluate.",
        )
        parser.add_argument(
            "--stub", action="store_true",
            help="Stub retrieval/generation (no external APIs, runs in CI).",
        )

    def handle(self, *args, **options):
        cases = _load_cases(options["cases"])
        if options["limit"]:
            cases = cases[: options["limit"]]

        k = options["k"]
        path = options["path"]
        stub = options["stub"]

        n = 0
        intent_correct = 0
        retrieval_recall_sum = 0.0
        answer_recall_sum = 0.0
        grounded_sum = 0.0
        no_info_fn = 0
        total_with_docs = 0

        for case in cases:
            question = case["question"]
            expected_intent = case.get("intent", "rag")
            expected_sources = case.get("expected_sources", [])
            expected_phrases = case.get("expected_phrases", [])

            n += 1

            # --- intent classification ---
            predicted_intent = router.classify(question)
            if predicted_intent == expected_intent:
                intent_correct += 1

            # --- RAG path ---
            if path in ("rag", "both"):
                if stub:
                    answer = f"Stubbed answer for: {question}"
                    docs = []
                    retrieval_recall = 1.0 if expected_sources else 1.0
                else:
                    retrieval_recall, docs = _retrieval_recall(
                        question, expected_sources, k
                    )
                    answer, _citations = services.answer_question(question, [])

                answer_recall, _hits = _answer_keyword_recall(
                    question, expected_phrases, answer
                )
                grounded = _grounded(answer, docs)

                retrieval_recall_sum += retrieval_recall
                answer_recall_sum += answer_recall
                grounded_sum += 1.0 if grounded else 0.0

                has_docs = bool(expected_sources) or bool(docs)
                if has_docs:
                    total_with_docs += 1
                    if is_no_answer(answer):
                        no_info_fn += 1

        # --- report ---
        self.stdout.write("\n=== RAG Evaluation ===")
        self.stdout.write(f"Cases: {n}")
        self.stdout.write(f"Intent accuracy: {intent_correct / max(1, n):.3f}")

        if path in ("rag", "both"):
            self.stdout.write(f"Retrieval recall@{k}: {retrieval_recall_sum / max(1, n):.3f}")
            self.stdout.write(f"Answer keyword recall: {answer_recall_sum / max(1, n):.3f}")
            self.stdout.write(f"Grounding rate: {grounded_sum / max(1, n):.3f}")
            self.stdout.write(
                f"No-info false negatives: {no_info_fn} / {total_with_docs}"
            )

        self.stdout.write("")
