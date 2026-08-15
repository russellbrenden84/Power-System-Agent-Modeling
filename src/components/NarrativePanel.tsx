/** Auto-generated executive readout, with a copy-to-clipboard action. */

import { useState } from 'react';
import { narrativeToText, type NarrativeSection } from '../sim/narrative.ts';
import { Card } from './controls.tsx';

const TONE_PILL: Record<NarrativeSection['tone'], { cls: string; icon: string; label: string }> = {
  good: { cls: 'pill--good', icon: '✓', label: 'favourable' },
  warning: { cls: 'pill--warning', icon: '⚠', label: 'attention' },
  critical: { cls: 'pill--critical', icon: '⛔', label: 'critical' },
  neutral: { cls: 'pill--neutral', icon: '•', label: 'context' },
};

/** Renders **bold** spans without pulling in a markdown dependency. */
function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p,
      )}
    </>
  );
}

export function NarrativePanel({
  sections,
  title,
}: {
  sections: NarrativeSection[];
  title: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(narrativeToText(sections, title));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Card
      title="Narrative summary"
      sub="Generated from the results, not from the configuration — it cannot claim a benefit the run did not produce."
      actions={
        <button className="btn btn--sm" onClick={copy}>
          {copied ? '✓ Copied' : 'Copy for brief'}
        </button>
      }
    >
      {sections.map((s) => {
        const tone = TONE_PILL[s.tone];
        return (
          <div className="narrative-section" key={s.heading}>
            <div className="narrative-heading">
              {s.heading}
              <span className={`pill ${tone.cls}`}>
                {tone.icon} {tone.label}
              </span>
            </div>
            <div className="narrative-body">
              <RichText text={s.body} />
            </div>
          </div>
        );
      })}
    </Card>
  );
}
