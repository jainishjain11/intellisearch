import Link from "next/link";
import { GlassFilter, GlassPanel } from "./components/glass-panel";
import { HeroNetwork } from "./components/hero-network";
import { LandingMotion, Reveal } from "./components/landing-motion";

export default function Landing() {
  return <div className="landing">
    <GlassFilter />
    <LandingMotion />
    <header className="site-nav shell">
      <GlassPanel className="nav-inner">
        <Link href="/" className="brand"><span className="brand-mark" aria-hidden="true">◈</span> IntelliSearch</Link>
        <nav aria-label="Main navigation"><a href="#workflow">How it works</a><a href="#sources">Sources</a></nav>
        <Link href="/workspace" className="action action-small">Open workspace</Link>
      </GlassPanel>
    </header>
    <main>
      <section className="hero shell">
        <HeroNetwork />
        <div className="hero-copy">
          <p className="eyebrow"><span aria-hidden="true">✳</span> Your document workspace</p>
          <h1>Find the answer.<br /><em>See the source.</em></h1>
          <p className="hero-description">Ask your documents a question and see exactly which source supports the answer.</p>
          <div className="hero-actions">
            <Link href="/workspace" className="action">Open workspace</Link>
            <a className="secondary-action" href="#workflow">Explore the workflow</a>
          </div>
        </div>
        <div className="hero-formats" aria-label="Supported formats">PDF <i /> DOCX <i /> TXT <i /> Markdown</div>
      </section>
      <section className="workflow shell" id="workflow">
        <Reveal><p className="eyebrow">How it works</p><h2>From file to answer.</h2></Reveal>
        <div className="feature-grid">
          {[
            ["↥", "Upload your material", "Add policies, research, or notes to a workspace and watch each file’s indexing status."],
            ["◌", "Ask a question", "Search your workspace in plain language. Answers appear as they’re generated."],
            ["⌘", "Check the source", "Open up the evidence trail with document, page, and chunk references."],
          ].map(([icon, title, description]) =>
            <Reveal key={title}><GlassPanel className="feature">
              <span className="feature-icon" aria-hidden="true">{icon}</span>
              <h3>{title}</h3><p>{description}</p>
            </GlassPanel></Reveal>)}
        </div>
      </section>
      <section className="showcase shell" id="sources">
        <Reveal><p className="eyebrow">Source citations</p><h2>Trace the answer back to the page.</h2>
          <p className="section-copy">Keep each search within its workspace. When the documents don&apos;t contain an answer, IntelliSearch says so.</p>
          <Link href="/workspace" className="action">Try it in your workspace</Link>
        </Reveal>
        <GlassPanel className="showcase-preview">
          <div className="preview-label">Example answer</div>
          <p className="preview-question">When does the evacuation drill begin?</p>
          <p>The drill begins at <strong>9:30 AM.</strong> Staff should gather in the lighthouse courtyard.</p>
          <div className="preview-source"><span aria-hidden="true">▤</span><div><strong>Evacuation plan.pdf</strong><small>Page 2 · Source excerpt</small></div></div>
        </GlassPanel>
      </section>
    </main>
    <footer className="site-footer shell"><Link className="brand" href="/">◈ IntelliSearch</Link><Link href="/workspace">Open workspace</Link></footer>
  </div>;
}
