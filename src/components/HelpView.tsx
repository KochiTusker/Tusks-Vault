import { AboutPage } from "./AboutPage";
import { BeginnerGuidePage } from "./BeginnerGuidePage";
import { DocsViewer } from "./DocsViewer";
import { FaqPage } from "./FaqPage";

export type HelpPage = "docs" | "beginner" | "faq" | "about";

const PAGES: Array<[HelpPage, string]> = [
  ["docs", "Documentation"],
  ["beginner", "Beginner's Guide"],
  ["faq", "FAQ"],
  ["about", "About"],
];

/** The Help view. Which page is open is held by the dashboard, not here, so
 *  Help reopens on the page it was left on. */
export function HelpView({ page, onPage }: { page: HelpPage; onPage: (page: HelpPage) => void }) {
  return (
    <div className="space-y-4">
      {/* Documentation lives under one roof: the docs browser, the
          beginner's guide, the FAQ and About are pages of Help, not
          top-level destinations. */}
      <div className="flex bg-black/40 p-1 rounded-xl border border-white/10 overflow-x-auto w-fit max-w-full">
        {PAGES.map(([id, label]) => (
          <button
            key={id}
            onClick={() => onPage(id)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all whitespace-nowrap ${page === id ? "bg-gold-500 text-ink-950" : "text-white/40 hover:text-white/60"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {page === "docs" && <DocsViewer />}
      {page === "beginner" && <BeginnerGuidePage />}
      {page === "faq" && <FaqPage />}
      {page === "about" && <AboutPage />}
    </div>
  );
}
