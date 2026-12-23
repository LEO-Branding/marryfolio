import { createMailTemplates, type MailTemplateDef } from "@app/core";

export const RSVP_RECEIVED = "wedding.rsvpReceived";

export const WEDDING_MAIL_TEMPLATES: MailTemplateDef[] = [
  {
    key: RSVP_RECEIVED,
    label: { vi: "Thông báo khách trả lời tham dự", ja: "出欠回答のお知らせ" },
    scope: "tenant",
    variables: {
      guestName: { vi: "Tên khách", ja: "ゲスト名" },
      weddingTitle: { vi: "Tên đám cưới", ja: "結婚式のタイトル" },
      summary: { vi: "Câu trả lời của khách cho từng sự kiện", ja: "各イベントへのゲストの回答" },
      rsvpUrl: { vi: "Đường dẫn tới trang tổng hợp trả lời", ja: "回答一覧ページへのリンク" },
    },
    defaultSubject: "{{guestName}} đã trả lời lời mời: {{weddingTitle}}",
    defaultBody: [
      "Xin chào,",
      "{{guestName}} vừa gửi câu trả lời cho {{weddingTitle}}:",
      "{{summary}}",
      "Xem tất cả câu trả lời:",
      "{{rsvpUrl}}",
    ].join("\n\n"),
    translations: {
      ja: {
        subject: "{{guestName}}様からご返信がありました（{{weddingTitle}}）",
        body: [
          "{{guestName}}様から{{weddingTitle}}への出欠のご返信が届きました。",
          "{{summary}}",
          "すべてのご返信を見る:",
          "{{rsvpUrl}}",
        ].join("\n\n"),
      },
    },
  },
];

// module-wedding cannot import app-config (a cycle), so it renders from its own template list; a tenant
// override still applies because `effective` reads the tenant's saved text from the database.
export const weddingMailTemplates = () => createMailTemplates(WEDDING_MAIL_TEMPLATES, { appName: "" });
