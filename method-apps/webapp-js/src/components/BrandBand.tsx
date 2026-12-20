import type { DesignLogo, DesignLogos } from "@/lib/design";

interface BrandBandProps {
  /** The name the app was published under: the logo's alt text, and the wordmark without one. */
  brandName: string;
  logos: DesignLogos | null;
}

/**
 * The organization's band across the top of an app that wears a design: the
 * page's `header` landmark, edge to edge and 56 px tall at every width, with the
 * organization's logo centred on it both ways, or its name when it has no logo,
 * 18 px and semibold on one line cut with an ellipsis.
 *
 * It is painted with the header colour (`--app-header`). `data-brand-band` is how
 * a design knows it: a page shell that has a band of its own lays this one on it
 * and makes it see-through.
 *
 * Each logo's box is sized from its recorded shape, so the band does not shift
 * when the picture arrives. A logo is at most 28 px tall below 768 px and 32 px
 * from there, never wider than the band, and always fitted inside its box, never
 * cropped or stretched. A dark logo takes the light one's place in the dark
 * theme, and a logo drawn for white alone sits on a small white rounded tile
 * there.
 */
export function BrandBand({ brandName, logos }: BrandBandProps) {
  return (
    <header
      data-brand-band
      className="flex h-14 w-full items-center justify-center bg-app-header px-4 text-app-header-foreground lg:px-6"
    >
      {logos === null ? (
        <span className="min-w-0 truncate text-lg font-semibold">{brandName}</span>
      ) : (
        <span
          className={
            logos.tileInDark
              ? "flex min-w-0 max-w-full dark:rounded dark:bg-white dark:p-1.5"
              : "flex min-w-0 max-w-full"
          }
        >
          <Logo
            logo={logos.light}
            brandName={brandName}
            shown={logos.dark === null ? "block" : "block dark:hidden"}
          />
          {logos.dark !== null && (
            <Logo logo={logos.dark} brandName={brandName} shown="hidden dark:block" />
          )}
        </span>
      )}
    </header>
  );
}

function Logo({ logo, brandName, shown }: { logo: DesignLogo; brandName: string; shown: string }) {
  return (
    // A plain <img>, not next/image: the file is the logo as the organization
    // uploaded it, and re-encoding a brand mark, an SVG above all, is not this
    // app's to do.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={logo.src}
      alt={brandName}
      width={logo.width}
      height={logo.height}
      className={`${shown} h-7 w-auto max-w-full object-contain md:h-8`}
    />
  );
}
