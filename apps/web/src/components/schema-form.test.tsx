import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FieldSpec } from "@/lib/schema-form";
import { SchemaForm, type SchemaFormText } from "./schema-form";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/lib/use-action-form", () => ({ useActionForm: () => [null, {}, false] }));
vi.mock("@/components/action-result", () => ({ Result: () => null }));
vi.mock("@/lib/upload-client", () => ({ UploadError: class extends Error {}, uploadFile: vi.fn() }));

const text: SchemaFormText = {
  save: "Lưu",
  saving: "Đang lưu",
  addItem: "Thêm",
  removeItem: "Xoá",
  imageUrl: "Đường dẫn ảnh",
  upload: "Tải ảnh lên",
  uploading: "Đang tải",
  uploaded: "Ảnh đã tải lên",
  removeImage: "Bỏ ảnh",
  uploadFailed: "Lỗi",
  changeImage: "Đổi ảnh",
  orPasteLink: "hoặc dán liên kết",
  sampleImage: "Đang dùng ảnh mẫu",
};

const fields: FieldSpec[] = [
  { key: "share", label: "Chia sẻ", required: false, kind: "object", fields: [{ key: "image", label: "Ảnh chia sẻ", required: false, kind: "image" }] },
  {
    key: "gift",
    label: "Quà",
    required: false,
    kind: "object",
    fields: [
      {
        key: "accounts",
        label: "Tài khoản",
        required: false,
        kind: "array",
        itemLabel: "Tài khoản",
        fields: [{ key: "qr", label: "Ảnh mã QR", required: false, kind: "image" }],
      },
    ],
  },
];

const render = (values: [string, string][], sampleImages: string[] = ["assets/share.jpg"]) =>
  renderToStaticMarkup(
    <SchemaForm
      version="v1"
      action={vi.fn()}
      fields={fields}
      values={values}
      canWrite
      text={text}
      optionLabels={{}}
      sampleImages={sampleImages}
    />,
  );

describe("ImageField", () => {
  it("offers a labelled, visually hidden file input inside a visible upload button, and the URL as secondary", () => {
    const html = render([]);
    expect(html).toContain('type="file"');
    expect(html).toContain('class="sr-only"');
    expect(html).toContain('aria-label="Tải ảnh lên: Ảnh chia sẻ"');
    expect(html).toContain("hoặc dán liên kết");
    expect(html).toContain('name="share.image"');
    expect(html).not.toMatch(/zinc/);
  });

  it("renders the control for an image inside an array row, with its own anchor id", () => {
    const html = render([["gift.accounts.0.__item", "1"]]);
    expect(html).toContain('id="field-gift.accounts.0.qr"');
    expect(html).toContain('aria-label="Tải ảnh lên: Ảnh mã QR"');
  });

  it("shows a preview and a change/remove pair for an uploaded file, without the URL box", () => {
    const html = render([["share.image.fileId", "abc"]]);
    expect(html).toContain("/api/files/abc?inline=1");
    expect(html).toContain("Đổi ảnh");
    expect(html).toContain("Bỏ ảnh");
    expect(html).not.toContain('name="share.image"');
  });

  it("warns next to the field when the value is still a template sample asset", () => {
    const html = render([["share.image", "assets/share.jpg"]]);
    expect(html).toContain("Đang dùng ảnh mẫu");
  });

  it("does not warn for the couple's own link or an empty field", () => {
    expect(render([["share.image", "https://example.com/a.jpg"]])).not.toContain("Đang dùng ảnh mẫu");
    expect(render([])).not.toContain("Đang dùng ảnh mẫu");
  });
});
