import { CareThreadHome } from "../src/components/homepage/care-thread-home";
import { marketingMetadata } from "../src/lib/seo";
export const metadata = marketingMetadata("home", "/");
export default function HomePage() {
  return <CareThreadHome />;
}
