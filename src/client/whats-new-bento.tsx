import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { EngineMark, LinearMark, SlackMark } from "./BrandMarks.js";
import { FridayMark, Icon } from "./icons.js";
import { openOutside } from "./openOutside.js";
import { BlobFace } from "./teammate-face.js";
import { REPO_URL, WHATS_NEW, notesUrl, type BentoArt } from "./whats-new.js";
import "./whats-new-bento.css";

/**
 * What's new as the release's own bento (Arun, 2026-12-01, of the v0.4.9 cover: "instead of the whats new modal thing we should
 * have this appear with our own modal design for it"). The kit dialog's frame, close and foot (whats-new.css); inside, a headline
 * tile with what else came, then the release's tiles, each a small piece of the app over one title line and one description line,
 * the same in every tile. Loaded only when the sheet opens (WhatsNew.tsx).
 */
export function BentoSheet({ onClose }: { onClose: () => void }) {
  const got = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    got.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const { version, summary, bento } = WHATS_NEW;
  if (!bento) return null;
  return createPortal(
    <div className="overlay wn-overlay wnb-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="wn wnb" role="dialog" aria-modal="true" aria-label={`What's new in Friday ${version}`}>
        <div className="wnb-grid">
          <div className="wnb-hero">
            <div className="wnb-brand">
              <FridayMark size={22} />
              Friday
            </div>
            <span className="wnb-ver">
              <i aria-hidden="true" />
              New in {version}
            </span>
            <h2>{bento.headline}</h2>
            <p className="wnb-sub">{summary}</p>
            {bento.also.length > 0 && (
              <div className="wnb-also">
                <h3>Also new</h3>
                <ul>
                  {bento.also.map((a) => (
                    <li key={a}>
                      <span className="wnb-tick" aria-hidden="true">
                        <Icon name="check" size={10} />
                      </span>
                      {a}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {bento.tiles.map((t, i) => (
            <div key={t.art} className={`wnb-tile${i === 0 ? " wide" : ""}`} style={{ animationDelay: `${60 + i * 45}ms` }}>
              <div className="wnb-stage" aria-hidden="true">
                <Art art={t.art} />
              </div>
              <div className="wnb-cap">
                <b>{t.title}</b>
                <span>{t.line}</span>
              </div>
            </div>
          ))}
        </div>
        <button type="button" className="wn-x wnb-x" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
        <footer className="wn-foot">
          <button type="button" className="wn-notes" onClick={() => openOutside(notesUrl(version))}>
            Read the full notes
            <Icon name="arrowUpRight" size={13} />
          </button>
          <button type="button" className="wn-notes wn-star" onClick={() => openOutside(REPO_URL)}>
            <Icon name="star" size={13} />
            Star on GitHub
          </button>
          <button ref={got} type="button" className="btn small primary wn-got" onClick={onClose}>
            Got it
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}

// The tiles' drawings: small pieces of the app as the release cover draws them (HQ release-covers/0.4.11).
const CAPTAIN = "v2:Ivy-7";
const tick = <span className="wnb-mk ok" aria-hidden="true"><Icon name="check" size={9} /></span>;

function Art({ art }: { art: BentoArt }) {
  // 0.4.15 (2026-12-09, "The crew works overnight"): the night's log, a coding tool's own check, the phone, Slack and Linear, the repo's ways.
  if (art === "night")
    return (
      <div className="wnb-card wnb-rows wnb-night">
        <div className="wnb-hd"><Icon name="moon" size={12} /><b>While you were away</b><em>11 pm – 7 am</em></div>
        <div className="wnb-line"><BlobFace seed="Sage" size={14} /><span><b>Sage</b> replied in #support</span><em>allowed overnight · <u>Undo</u></em></div>
        <div className="wnb-line"><BlobFace seed="Nova" size={14} /><span><b>Nova</b> pushed nova/docs-fix</span><em><u>Undo</u></em></div>
        <div className="wnb-line"><span className="wnb-mk todo" aria-hidden="true" /><span>Deploy to production</span><em>waits for you</em></div>
      </div>
    );
  if (art === "done")
    return (
      <div className="wnb-card wnb-rows wnb-done">
        <div className="wnb-hd"><EngineMark tool="claude" size={12} /><b>Claude Code</b></div>
        <div className="wnb-line">{tick}<span>Done means</span><em>tests pass</em></div>
        <div className="wnb-line">{tick}<span>Checked</span><em>14 tests</em></div>
        <div className="wnb-line">{tick}<span>Second review</span><em>Codex</em></div>
      </div>
    );
  if (art === "phone")
    return (
      <div className="wnb-ph">
        <div className="wnb-card wnb-note">
          <div className="wnb-who"><FridayMark size={12} />Friday<span>now</span></div>
          <b>Claude Code needs you</b>
          <span>Run the migration?</span>
          <div className="wnb-btns"><i className="p">Allow</i><i>Deny</i></div>
        </div>
      </div>
    );
  if (art === "chat")
    return (
      <div className="wnb-card wnb-rows wnb-agents">
        <div className="wnb-row"><SlackMark size={12} /><b>Maya</b><span>@Friday fix login</span></div>
        <div className="wnb-row"><LinearMark size={12} /><b>ENG-212</b><span>To Friday</span></div>
        <div className="wnb-row"><FridayMark size={12} /><b>Friday</b><span className="wnb-chip">On it</span></div>
      </div>
    );
  if (art === "ways")
    return (
      <div className="wnb-card wnb-rows wnb-ways">
        <div className="wnb-hd"><Icon name="folder" size={12} /><b>web-app</b><em>how it works</em></div>
        <div className="wnb-line"><span>Test</span><code>npm test</code></div>
        <div className="wnb-line"><span>Lint</span><code>npm run lint</code></div>
        <div className="wnb-line"><span>Commits</span><code>fix(cart): …</code></div>
      </div>
    );
  // 0.4.14 (Arun, 2026-12-08: the "Your crew, always on" cover, approved): the box, the crew kept running, Race, clean cards, limits.
  if (art === "box")
    return (
      <div className="wnb-card wnb-box">
        <span className="wnb-ctx"><Icon name="terminal" size={11} />Terminal · <code>npm test</code> · <b>3 failed</b></span>
        <p className="wnb-typed">fix these and open a PR</p>
        <div className="wnb-row wnb-to"><EngineMark tool="claude" size={12} /><span>Goes to <b>Claude Code</b></span><kbd>Tab</kbd></div>
      </div>
    );
  if (art === "keep")
    return (
      <div className="wnb-card wnb-keep">
        <b>Keep the crew working?</b>
        <span>Sage and Nova are on tasks.</span>
        <div className="wnb-btns"><i className="p">Keep running</i><i>Quit all</i></div>
      </div>
    );
  if (art === "race")
    return (
      <div className="wnb-card wnb-rows wnb-agents">
        <div className="wnb-row"><EngineMark tool="claude" size={12} /><b>Claude Code</b><span>+4 −0</span></div>
        <div className="wnb-row"><EngineMark tool="codex" size={12} /><b>Codex</b><span className="wnb-chip">Leads</span></div>
        <div className="wnb-row"><EngineMark tool="cursor" size={12} /><b>Cursor</b><span>Running tests…</span></div>
      </div>
    );
  if (art === "cards")
    return (
      <div className="wnb-card wnb-rows wnb-agents">
        <div className="wnb-row"><Icon name="file" size={12} /><b>Tracker</b><span>Doc · Sage</span></div>
        <div className="wnb-row"><Icon name="grid" size={12} /><b>Channels</b><span>Table · 24 rows</span></div>
        <div className="wnb-row"><Icon name="mail" size={12} /><b>Hello</b><span>Email · Send</span></div>
      </div>
    );
  if (art === "limits")
    return (
      <div className="wnb-card wnb-rows wnb-agents">
        <div className="wnb-row"><BlobFace seed="Sage" size={14} /><b>Sage</b><span>Haiku</span></div>
        <div className="wnb-row"><BlobFace seed="Nova" size={14} /><b>Nova</b><span>Sonnet · a refactor</span></div>
      </div>
    );
  if (art === "ticket")
    return (
      <div className="wnb-flow">
        <div className="wnb-card wnb-issue">
          <div className="wnb-who"><b className="wnb-num">#214</b>Issue</div>
          <p>Cart total is off</p>
        </div>
        <span className="wnb-arrow" aria-hidden="true"><Icon name="arrowRight" size={13} /></span>
        <div className="wnb-card wnb-rows wnb-steps">
          <div className="wnb-line">{tick}<span>Planned</span></div>
          <div className="wnb-line">{tick}<span>Built</span></div>
          <div className="wnb-line">{tick}<span>Checked</span></div>
          <div className="wnb-line">{tick}<span>Reviewed</span></div>
        </div>
        <span className="wnb-arrow" aria-hidden="true"><Icon name="arrowRight" size={13} /></span>
        <div className="wnb-card wnb-pr">
          <div className="wnb-who"><Icon name="gitPullRequest" size={13} />Fix rounding</div>
          <span className="wnb-chip">Ready to merge</span>
        </div>
      </div>
    );
  if (art === "layout")
    return (
      <div className="wnb-card wnb-quad">
        {(["claude", "codex", "cursor", "claude"] as const).map((t, i) => (
          <div key={i} className="wnb-q">
            <div className="wnb-qh"><EngineMark tool={t} size={11} />{["Cart fix", "Search", "Sign-up", "Dark mode"][i]}</div>
            <i style={{ width: `${[78, 62, 70, 54][i]}%` }} />
            <i style={{ width: `${[52, 74, 44, 66][i]}%` }} />
          </div>
        ))}
      </div>
    );
  if (art === "review")
    return (
      <div className="wnb-card wnb-rv">
        <div className="wnb-seg"><span className="on">Changes</span><span>Summary</span><span>Commits</span></div>
        <div className="wnb-row"><Icon name="file" size={12} /><b>cart.ts</b><span><em className="ad">+8</em> <em className="rm">−3</em></span></div>
        <div className="wnb-row"><Icon name="file" size={12} /><b>cart.test.ts</b><span><em className="ad">+21</em></span></div>
      </div>
    );
  if (art === "browser")
    return (
      <div className="wnb-card wnb-br">
        <div className="wnb-url"><Icon name="globe" size={11} /><span>localhost:3000</span><Icon name="phone" size={11} /></div>
        <div className="wnb-page">
          <i style={{ width: "46%" }} />
          <div className="wnb-pt"><i style={{ width: "70%" }} /><i style={{ width: "52%" }} /></div>
          <span className="wnb-pin" aria-hidden="true"><Icon name="pointer" size={12} /></span>
        </div>
      </div>
    );
  if (art === "move")
    return (
      <div className="wnb-mv">
        <div className="wnb-card wnb-pc"><Icon name="monitor" size={14} /><b>MacBook</b><span>here</span></div>
        <div className="wnb-card wnb-th"><EngineMark tool="claude" size={12} /><b>Cart fix</b><span>fix/cart</span></div>
        <div className="wnb-card wnb-pc"><Icon name="server" size={14} /><b>Studio</b><span>carries on</span></div>
      </div>
    );
  if (art === "tabs")
    return (
      <div className="wnb-card wnb-win">
        <div className="wnb-grp" style={{ flex: 0.62 }}>
          <div className="wnb-bar">
            <span className="wnb-tb on"><EngineMark tool="claude" size={11} />Dark mode</span>
          </div>
          <div className="wnb-bd">
            <span className="wnb-bub me">Add a dark mode</span>
            <div className="wnb-said"><b><EngineMark tool="claude" size={11} />Claude Code</b>Done: a toggle in the header.</div>
          </div>
        </div>
        <div className="wnb-grp" style={{ flex: 1.6 }}>
          <div className="wnb-bar">
            <span className="wnb-tb">Thread <span className="wnb-n">2</span></span>
            <span className="wnb-tb on"><Icon name="file" size={11} />theme.ts</span>
            <span className="wnb-tb"><Icon name="globe" size={11} />localhost</span>
            <span className="wnb-tb"><Icon name="terminal" size={11} />Terminal</span>
          </div>
          <div className="wnb-bd">
            <div className="wnb-code"><i>1</i><em>export const</em> themes = {"{"}</div>
            <div className="wnb-code ad"><i>2</i>  dark: <span className="s">"#141416"</span>,</div>
            <div className="wnb-code ad"><i>3</i>  light: <span className="s">"#ffffff"</span>,</div>
            <div className="wnb-code"><i>4</i>{"};"}</div>
          </div>
        </div>
      </div>
    );
  if (art === "checks")
    return (
      <div className="wnb-card wnb-checks">
        <div className="wnb-who"><EngineMark tool="claude" size={14} />Claude Code</div>
        <p>Dark mode on every page.</p>
        <div className="wnb-row">{tick}<b>Verified</b><span>14 tests</span></div>
        <div className="wnb-row">{tick}<b>Walked</b><span>in a browser</span></div>
        <div className="wnb-row">{tick}<b>Reviewed</b><span>by Codex</span></div>
      </div>
    );
  if (art === "threadtab")
    return (
      <>
        <div className="wnb-card wnb-rows wnb-agents">
          <div className="wnb-hd">Agents <span>2</span></div>
          <div className="wnb-row"><EngineMark tool="claude" size={14} /><b>Claude Code</b><span className="wnb-chip">Checked</span></div>
          <div className="wnb-row"><EngineMark tool="codex" size={14} /><b>Codex</b><span className="wnb-chip">Done</span></div>
        </div>
        <div className="wnb-add"><Icon name="plus" size={12} />Add agent</div>
      </>
    );
  if (art === "git")
    return (
      <div className="wnb-card wnb-git">
        <div className="wnb-msg">Add a dark mode toggle</div>
        <div className="wnb-split">
          <span><Icon name="gitCommit" size={13} />Commit 3 files</span>
          <span><Icon name="chevronDown" size={11} /></span>
        </div>
        <div className="wnb-next">then <b>Push</b> · <b>Create pull request</b></div>
      </div>
    );
  return (
    <div className="wnb-card wnb-rows wnb-capt">
      <div className="wnb-hd"><BlobFace seed={CAPTAIN} size={18} /><b>web-app</b><em>Dark mode</em></div>
      <div className="wnb-line">{tick}<span>Plan approved</span><em>9:02</em></div>
      <div className="wnb-line"><span className="wnb-mk live" aria-hidden="true" /><span>Building</span><em>2 agents</em></div>
      <div className="wnb-line"><span className="wnb-mk todo" aria-hidden="true" /><span>Release</span><em>your OK</em></div>
    </div>
  );
}
