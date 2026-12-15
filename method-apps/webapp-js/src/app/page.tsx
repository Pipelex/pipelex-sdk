import { connection } from "next/server";
import { AppPage } from "@/components/AppPage";
import { brandingFromApi } from "@/lib/branding";
import { readAppBranding } from "@/lib/brandingRead";

export default async function Home() {
  // Rendered per request, never at build time: the page wears the kit that the
  // first method's app wears as it stands now, read with the deployment's key,
  // which a build does not have. A read that fails renders the page unbranded.
  await connection();
  return <AppPage branding={brandingFromApi(await readAppBranding())} />;
}
