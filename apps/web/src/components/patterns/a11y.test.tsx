import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LabeledBadge } from "./labeled-badge";
import { ProgressRing } from "./progress-ring";

describe("ProgressRing", () => {
  it("announces the label together with the rounded percent", () => {
    const html = renderToStaticMarkup(<ProgressRing value={0.615} label="RSVP" />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="RSVP 62%"');
  });

  it("announces 0% for NaN and clamps above 1", () => {
    expect(renderToStaticMarkup(<ProgressRing value={Number.NaN} label="RSVP" />)).toContain('aria-label="RSVP 0%"');
    expect(renderToStaticMarkup(<ProgressRing value={3} label="RSVP" />)).toContain('aria-label="RSVP 100%"');
  });
});

describe("LabeledBadge", () => {
  it("renders the label as sr-only text before the value and keeps the title", () => {
    const html = renderToStaticMarkup(<LabeledBadge label="Group" variant="outline">Friends</LabeledBadge>);
    expect(html).toContain('<span class="sr-only">Group: </span>Friends');
    expect(html).toContain('title="Group"');
  });
});
