import type { Metadata } from "next";
import { DeviceTheme, FIRST_THEME_SCRIPT } from "@/components/DeviceTheme";
import { HydrationMark } from "@/components/HydrationMark";
import { ResultEnv } from "@/components/ResultEnv";
import { DESIGN } from "@/design/design";
import { SITE } from "@/site";
// The shadcn semantic tokens the form kernel's controls are written against —
// CSS variables only, no preflight, so it is safe beside this app's own Tailwind
// build. Imported first so anything in globals.css can override a token.
import "@pipelex/mthds-form/theme.css";
import "./globals.css";
// The design the app was published with, when it wears one. Its rules are
// scoped to `html[data-design]`, which outranks the two sheets above.
import "@/design/design.css";

export const metadata: Metadata = {
  title: SITE.title,
  description: SITE.description,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const body = (
    // `ResultEnv` is the app's resolver for a run's stored files, mounted once
    // above every method so each result view paints them through the assets
    // route. See `src/components/ResultEnv.tsx`.
    <body className="antialiased">
      <ResultEnv>{children}</ResultEnv>
      {/* Sets `html[data-hydrated]` once the page is live, for a browser
          script to wait on. See `src/components/HydrationMark.tsx`. */}
      <HydrationMark />
      {DESIGN !== null && <DeviceTheme />}
    </body>
  );
  if (DESIGN === null) return <html lang="en">{body}</html>;
  return (
    // `data-design` is what the design's stylesheet is scoped to. It is rendered
    // here rather than set by a script, which React would undo if it ever
    // rebuilt the document. The theme's class is the script's, and the one
    // difference from the server's markup that React is told to accept.
    <html lang="en" data-design="" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: FIRST_THEME_SCRIPT }} />
        {DESIGN.fonts.map((href) => (
          <link key={href} rel="stylesheet" href={href} />
        ))}
      </head>
      {body}
    </html>
  );
}
