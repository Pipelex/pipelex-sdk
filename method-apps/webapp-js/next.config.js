/** @type {import('next').NextConfig} */
const nextConfig = {
  // No `serverActions.bodySizeLimit`: Server Actions keep Next's 1 MB default.
  // A dropped file goes from the browser straight to Pipelex storage with an
  // upload grant (src/hooks/useFileInputs.ts), so a grant action only receives
  // a file's name, type, size and SHA-256, and a run only references. What can still
  // reach the limit is a run's text and other typed values, so `useRun`
  // measures them first and refuses a set past `MAX_RUN_INPUT_BYTES`
  // (src/lib/runRequest.ts) with the size and the limit, rather than let Next
  // refuse the body where the browser would only see an unreachable server.
  // Raise both together; a test holds them to each other.
  // The floating badge `next dev` draws on every page. The app is what its
  // developer shows people, and the badge is chrome of Next's, not of the app.
  // Next still surfaces compile and runtime errors with it off.
  devIndicators: false,
  // `next dev` logs every Server Function call with its arguments, which are
  // whatever a user typed into the form — a contract's text, a candidate's
  // details — and, before files went straight to storage, every document a user
  // dropped, printed whole as base64. Only the object form turns that one log
  // off: `logging: false` would silence the fetch logs too.
  logging: {
    serverFunctions: false,
  },
  async headers() {
    return [
      {
        // Every path EXCEPT the assets route, which sets its own headers in
        // `src/lib/assetHeaders.ts`. Two rules would collide there: a global
        // `X-Frame-Options: DENY` blocks framing even same-origin, so a PDF
        // result would no longer render in the kernel's document preview now
        // that the preview's src is a path on this origin, and the global
        // `Referrer-Policy` would contend with the stricter one the asset
        // response asks for.
        source: "/((?!api/assets/).*)",
        headers: [
          // No site may frame the app. docs/branding.md says how to allow one by
          // name, "An app inside another site".
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        // An SVG is a document that can carry a script. A design's logo is drawn
        // by an <img>, which runs none, but its file has an address of its own on
        // this origin, and opening it there must run none either.
        source: "/_next/static/media/:file(.*\\.svg)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
