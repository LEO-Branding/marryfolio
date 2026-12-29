import { z } from "zod";
import { CORE_XLSX_EXPORT } from "./entitlements.js";
import { MIME_SETS } from "./files/mime-sets.js";
import { runMailJob } from "./mail/outbox.js";
import { CORE_ACTIONS, defineModule } from "./module.js";
import { purgeRateLimits, purgeSignupRequests } from "./tenancy/signup.js";

export const coreModule = defineModule({
  id: "core",
  actions: CORE_ACTIONS,
  features: [CORE_XLSX_EXPORT],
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
    {
      key: "core.signup",
      label: { vi: "Xác nhận đăng ký", ja: "新規登録の確認" },
      scope: "platform",
      variables: {
        appName: { vi: "Tên ứng dụng", ja: "アプリ名" },
        signupUrl: { vi: "Đường dẫn tạo tài khoản (dùng một lần)", ja: "アカウント作成リンク（1回限り有効）" },
      },
      defaultSubject: "Hoàn tất đăng ký {{appName}}",
      defaultBody: [
        "Xin chào,",
        "Bạn vừa yêu cầu tạo tài khoản {{appName}}.",
        "Mở đường dẫn sau để tạo tài khoản và không gian đám cưới (có hiệu lực trong 24 giờ):",
        "{{signupUrl}}",
        "Nếu bạn không yêu cầu, hãy bỏ qua email này; chưa có tài khoản nào được tạo.",
      ].join("\n\n"),
      translations: {
        ja: {
          subject: "{{appName}}の新規登録を完了してください",
          body: [
            "こんにちは。",
            "{{appName}}のアカウント作成のリクエストを受け付けました。",
            "次のリンクからアカウントと結婚式のワークスペースを作成してください（有効期限は24時間です）：",
            "{{signupUrl}}",
            "お心当たりがない場合は、このメールを破棄してください。アカウントは作成されません。",
          ].join("\n\n"),
        },
      },
    },
    {
      key: "core.signupExisting",
      label: { vi: "Đăng ký bằng email đã có tài khoản", ja: "登録済みメールアドレスでの新規登録" },
      scope: "platform",
      variables: {
        appName: { vi: "Tên ứng dụng", ja: "アプリ名" },
        loginUrl: { vi: "Đường dẫn đăng nhập", ja: "ログインページのリンク" },
        resetUrl: { vi: "Đường dẫn quên mật khẩu", ja: "パスワード再設定ページのリンク" },
      },
      defaultSubject: "Bạn đã có tài khoản {{appName}}",
      defaultBody: [
        "Xin chào,",
        "Có người vừa dùng địa chỉ email này để đăng ký {{appName}}, nhưng địa chỉ này đã có tài khoản.",
        "Đăng nhập tại đây:",
        "{{loginUrl}}",
        "Nếu quên mật khẩu, hãy đặt lại tại đây:",
        "{{resetUrl}}",
        "Nếu không phải bạn, hãy bỏ qua email này; tài khoản của bạn không thay đổi.",
      ].join("\n\n"),
      translations: {
        ja: {
          subject: "{{appName}}のアカウントはすでに登録されています",
          body: [
            "こんにちは。",
            "このメールアドレスで{{appName}}の新規登録がありましたが、アカウントはすでに登録されています。",
            "ログインはこちら：",
            "{{loginUrl}}",
            "パスワードをお忘れの場合はこちらから再設定してください：",
            "{{resetUrl}}",
            "お心当たりがない場合は、このメールを破棄してください。アカウントに変更はありません。",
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
    {
      name: "signup-cleanup",
      description: "Delete sign-up requests older than 30 days and expired rate-limit counters",
      schedule: "30 18 * * *",
      env: ["DATABASE_URL"],
      async run(deps) {
        const now = deps.now();
        return { deleted: await purgeSignupRequests(deps.db, now), rateLimits: await purgeRateLimits(deps.db, now) };
      },
    },
  ],
});
