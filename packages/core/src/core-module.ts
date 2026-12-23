import { z } from "zod";
import { MIME_SETS } from "./files/mime-sets.js";
import { runMailJob } from "./mail/outbox.js";
import { CORE_ACTIONS, defineModule } from "./module.js";

export const coreModule = defineModule({
  id: "core",
  actions: CORE_ACTIONS,
  nav: [
    { href: "/settings", label: { vi: "Cài đặt", ja: "設定" }, action: "settings.manage", order: 900 },
    { href: "/settings/staff", label: { vi: "Thành viên", ja: "メンバー" }, action: "staff.manage", order: 910 },
    { href: "/settings/mail-templates", label: { vi: "Mẫu email", ja: "メールテンプレート" }, action: "mailTemplates.manage", order: 920 },
    { href: "/settings/audit", label: { vi: "Nhật ký", ja: "操作ログ" }, action: "audit.read", order: 930 },
  ],
  settings: {
    schema: z.object({
      // A line break would inject headers into every mail of the tenant.
      mailFromName: z.string().regex(/^[^\r\n]*$/),
      mailReplyTo: z.union([z.literal(""), z.email()]),
    }),
    defaults: { mailFromName: "", mailReplyTo: "" },
  },
  filePurposes: [
    {
      id: "core.import",
      maxBytes: 5 * 1024 * 1024,
      mimes: MIME_SETS.spreadsheet,
      writeAction: "settings.manage",
      readAction: "settings.manage",
      // Members import too (the route authorises the chosen import's own action), but an import file is private to its uploader.
      canRead: async (ctx, file) => file.ownerUserId === ctx.userId,
    },
  ],
  mailTemplates: [
    {
      key: "core.invite",
      label: { vi: "Lời mời tham gia", ja: "メンバー招待" },
      scope: "tenant",
      variables: {
        tenantName: { vi: "Tên tổ chức", ja: "ワークスペース名" },
        inviteUrl: { vi: "Đường dẫn chấp nhận lời mời (dùng một lần)", ja: "招待を承諾するリンク（1回限り有効）" },
        roleLabel: { vi: "Vai trò được mời", ja: "招待されたロール" },
        expiresAt: { vi: "Thời điểm lời mời hết hạn", ja: "招待の有効期限" },
      },
      defaultSubject: "Lời mời tham gia {{tenantName}}",
      defaultBody: [
        "Xin chào,",
        "Bạn được mời tham gia {{tenantName}} với vai trò {{roleLabel}}.",
        "Mở đường dẫn sau để chấp nhận lời mời (hết hạn lúc {{expiresAt}}):",
        "{{inviteUrl}}",
        "Nếu bạn không mong đợi email này, hãy bỏ qua nó.",
      ].join("\n\n"),
      translations: {
        ja: {
          subject: "{{tenantName}}への招待",
          body: [
            "こんにちは。",
            "{{tenantName}}に{{roleLabel}}として招待されました。",
            "次のリンクから招待を承諾してください（有効期限：{{expiresAt}}）：",
            "{{inviteUrl}}",
            "お心当たりがない場合は、お手数ですがこのメールを破棄してください。",
          ].join("\n\n"),
        },
      },
    },
    {
      key: "core.resetPassword",
      label: { vi: "Đặt lại mật khẩu", ja: "パスワード再設定" },
      scope: "platform",
      variables: {
        appName: { vi: "Tên ứng dụng", ja: "アプリ名" },
        resetUrl: { vi: "Đường dẫn đặt lại mật khẩu (dùng một lần)", ja: "パスワード再設定リンク（1回限り有効）" },
      },
      defaultSubject: "Đặt lại mật khẩu {{appName}}",
      defaultBody: [
        "Xin chào,",
        "Chúng tôi nhận được yêu cầu đặt lại mật khẩu tài khoản {{appName}} của bạn.",
        "Mở đường dẫn sau để đặt mật khẩu mới:",
        "{{resetUrl}}",
        "Nếu bạn không yêu cầu, hãy bỏ qua email này; mật khẩu của bạn không thay đổi.",
      ].join("\n\n"),
      translations: {
        ja: {
          subject: "{{appName}}のパスワード再設定",
          body: [
            "こんにちは。",
            "{{appName}}アカウントのパスワード再設定のリクエストを受け付けました。",
            "次のリンクから新しいパスワードを設定してください：",
            "{{resetUrl}}",
            "お心当たりがない場合は、お手数ですがこのメールを破棄してください。パスワードは変更されません。",
          ].join("\n\n"),
        },
      },
    },
  ],
  jobs: [
    {
      name: "mail",
      description: "Send queued outbox mail and poll delivery status",
      schedule: "*/5 * * * *",
      env: ["DATABASE_URL"],
      async run(deps) {
        if (!deps.mailer) {
          throw new Error("mail job needs RESEND_API_KEY, or APP_MAIL_DRY_RUN=1 for a rehearsal");
        }
        return runMailJob({ db: deps.db, mailer: deps.mailer, log: deps.log, now: deps.now });
      },
    },
  ],
});
