import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEMO_JP, DEMO_VN } from "@app/module-wedding/demo";
import { DemoBanner } from "./demo-banner";

describe("DemoBanner", () => {
  it("warns in the workspace's language and links to the seeded invitation and the entry page", () => {
    expect(renderToStaticMarkup(<DemoBanner locale="vi" market="vn" />)).toContain(`href="/i/${DEMO_VN.slug}"`);
    expect(renderToStaticMarkup(<DemoBanner locale="vi" market="jp" />)).toContain("Đừng nhập thông tin thật");
    const ja = renderToStaticMarkup(<DemoBanner locale="ja" market="jp" />);
    expect(ja).toContain("実際の個人情報は入力しないでください");
    expect(ja).toContain(`href="/i/${DEMO_JP.slug}"`);
    expect(ja).toContain('href="/demo"');
  });
});
