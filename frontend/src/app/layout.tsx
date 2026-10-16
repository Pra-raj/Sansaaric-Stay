import type { Metadata } from "next";
import Script from "next/script";
import { Manrope, Outfit } from "next/font/google";
import "../styles/globals.css";
import AuthModalHost from "@/components/auth/AuthModalHost";
import AuthProvider from "@/lib/auth-context";
import { AuthModalProvider } from "@/lib/auth-modal-context";
import { ThemeProvider, THEME_INIT_SCRIPT } from "@/lib/theme-context";
import { SavedProvider } from "@/lib/saved-context";
import { ChatProvider } from "@/lib/chat-context";

// Display type for headings (echoes the logo's wide-tracked caps),
// body type for UI with tabular numerals for prices.
const display = Outfit({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

const sans = Manrope({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Sansaaric Stay",
  description: "Travel the World, One Hotel at a Time.",
  icons: {
    icon: "/logo.jpg?v=2",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${display.variable} ${sans.variable}`}
    >
      <head>
        <Script
          id="theme-init"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
      </head>
      <body className="flex min-h-dvh flex-col">
        <ThemeProvider>
          <SavedProvider>
            <AuthProvider>
              <AuthModalProvider>
                <ChatProvider>
                  {children}
                  <AuthModalHost />
                </ChatProvider>
              </AuthModalProvider>
            </AuthProvider>
          </SavedProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}