"use client";
import { Fragment, useState } from "react";
import { ImageIcon, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { Result } from "@/components/action-result";
import type { ActionState } from "@/lib/action";
import type { FieldSpec } from "@/lib/schema-form";
import { ITEM_MARKER, itemIndices } from "@/lib/schema-form-names";
import { UploadError, uploadFile } from "@/lib/upload-client";
import { useActionForm } from "@/lib/use-action-form";

export type SchemaFormText = {
  save: string;
  saving: string;
  addItem: string;
  removeItem: string;
  imageUrl: string;
  upload: string;
  uploading: string;
  uploaded: string;
  removeImage: string;
  uploadFailed: string;
  changeImage: string;
  orPasteLink: string;
  sampleImage: string;
};

type Shared = {
  values: Map<string, string>;
  errors: Record<string, string>;
  text: SchemaFormText;
  optionLabels: Record<string, string>;
  /** Asset paths of the template samples; an image field still holding one gets a warning. */
  sampleImages: string[];
};

const input = "rounded border p-2";

function FieldError({ name, shared }: { name: string; shared: Shared }) {
  const message = shared.errors[name];
  return message ? (
    <span role="alert" className="text-xs text-destructive">
      {message}
    </span>
  ) : null;
}

function ImageField({ field, name, shared }: { field: FieldSpec; name: string; shared: Shared }) {
  const [url, setUrl] = useState(shared.values.get(name) ?? "");
  const [fileId, setFileId] = useState(shared.values.get(`${name}.fileId`) ?? "");
  const [busy, setBusy] = useState(false);
  const tErr = useTranslations("errors");
  const [error, setError] = useState<string | null>(null);
  const { text } = shared;
  const isSample = fileId === "" && shared.sampleImages.includes(url.trim());

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const out = await uploadFile("wedding.image", file);
      setFileId(out.fileId);
      setUrl("");
    } catch (err) {
      setError(err instanceof UploadError ? tErr(`upload.${err.code}`) : text.uploadFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    // The id is the target of the "fix this field" links on the overview page.
    <div id={`field-${name}`} className="flex scroll-mt-20 flex-col gap-2 text-sm">
      <span className="font-medium">{field.label}</span>
      <input type="hidden" name={`${name}.fileId`} value={fileId} />
      <div className="flex items-center gap-3">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted text-muted-foreground">
          {fileId ? (
            // eslint-disable-next-line @next/next/no-img-element -- private, session-checked file route
            <img src={`/api/files/${encodeURIComponent(fileId)}?inline=1`} alt={text.uploaded} className="h-full w-full object-cover" />
          ) : (
            <ImageIcon aria-hidden className="h-6 w-6" />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* The native input stays in the tab order (sr-only, not display:none); the label is the visible button. */}
          <label
            className={`inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60`}
          >
            <Upload aria-hidden className="h-4 w-4" />
            {busy ? text.uploading : fileId ? text.changeImage : text.upload}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              disabled={busy}
              aria-label={`${text.upload}: ${field.label}`}
              className="sr-only"
              onChange={(e) => {
                void onFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          {fileId && (
            <button type="button" onClick={() => setFileId("")} className="min-h-9 rounded-md border border-border px-3 py-1.5 text-sm hover:bg-accent">
              {text.removeImage}
            </button>
          )}
        </div>
      </div>
      {!fileId && (
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {text.orPasteLink}
          <input
            name={name}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={text.imageUrl}
            className="rounded-md border border-input bg-background p-2 text-sm text-foreground"
          />
        </label>
      )}
      {isSample && (
        <p role="status" className="text-xs text-warning">
          {text.sampleImage}
        </p>
      )}
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
      <FieldError name={name} shared={shared} />
    </div>
  );
}

function ArrayField({ field, name, shared }: { field: Extract<FieldSpec, { kind: "array" }>; name: string; shared: Shared }) {
  const [rows, setRows] = useState(() => itemIndices(shared.values.keys(), name));
  const full = field.maxItems !== undefined && rows.length >= field.maxItems;
  return (
    <fieldset className="flex flex-col gap-3 rounded border border-border p-3">
      <legend className="px-1 text-sm font-medium">{field.label}</legend>
      {rows.map((i) => (
        <div key={i} className="flex flex-col gap-2 rounded border border-dashed border-border p-3">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{field.itemLabel}</span>
            <button type="button" onClick={() => setRows(rows.filter((r) => r !== i))} className="rounded border px-2 py-1">
              {shared.text.removeItem}
            </button>
          </div>
          <input type="hidden" name={`${name}.${i}.${ITEM_MARKER}`} value="1" />
          <Fields fields={field.fields} prefix={`${name}.${i}.`} shared={shared} />
        </div>
      ))}
      <div>
        <button
          type="button"
          disabled={full}
          onClick={() => setRows([...rows, rows.length === 0 ? 0 : Math.max(...rows) + 1])}
          className="rounded border px-2 py-1 text-xs disabled:opacity-50"
        >
          {shared.text.addItem}: {field.itemLabel}
        </button>
      </div>
      <FieldError name={name} shared={shared} />
    </fieldset>
  );
}

function Field({ field, name, shared }: { field: FieldSpec; name: string; shared: Shared }) {
  const value = shared.values.get(name) ?? "";
  const label = (
    <>
      {field.label}
      {field.required && <span className="text-destructive"> *</span>}
    </>
  );
  switch (field.kind) {
    case "object":
      return (
        <fieldset className="flex flex-col gap-3 rounded border border-border p-3">
          <legend className="px-1 text-sm font-medium">{field.label}</legend>
          <Fields fields={field.fields} prefix={`${name}.`} shared={shared} />
        </fieldset>
      );
    case "array":
      return <ArrayField field={field} name={name} shared={shared} />;
    case "image":
      return <ImageField field={field} name={name} shared={shared} />;
    case "boolean":
      return (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name={name} defaultChecked={value === "on"} />
          {field.label}
        </label>
      );
    case "select":
      return (
        <label className="flex flex-col gap-1 text-sm">
          {label}
          <select name={name} defaultValue={value} className={input}>
            {!field.required && <option value="" />}
            {field.options.map((o) => (
              <option key={o} value={o}>
                {shared.optionLabels[o] ?? o}
              </option>
            ))}
          </select>
          <FieldError name={name} shared={shared} />
        </label>
      );
    default:
      return (
        <label className="flex flex-col gap-1 text-sm">
          {label}
          {field.kind === "textarea" ? (
            <textarea name={name} defaultValue={value} rows={4} maxLength={field.maxLength} className={input} />
          ) : (
            <input
              type={field.kind === "date" ? "date" : "text"}
              name={name}
              defaultValue={value}
              maxLength={field.maxLength}
              className={input}
            />
          )}
          <FieldError name={name} shared={shared} />
        </label>
      );
  }
}

function Fields({ fields, prefix, shared }: { fields: FieldSpec[]; prefix: string; shared: Shared }) {
  return (
    <>
      {fields.map((f) => (
        <Field key={f.key} field={f} name={prefix + f.key} shared={shared} />
      ))}
    </>
  );
}

/**
 * Renders the fields `schemaToFields` built; `values` are `contentToFormValues` of the draft. Only the field subtree is
 * keyed by `version`: a save changes it so array rows restart from the stored content, while the action state (and its
 * success message) lives above the key and survives the remount.
 */
export function SchemaForm({
  action,
  fields,
  values,
  canWrite,
  text,
  optionLabels,
  sampleImages = [],
  version,
}: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  fields: FieldSpec[];
  values: [string, string][];
  canWrite: boolean;
  text: SchemaFormText;
  optionLabels: Record<string, string>;
  sampleImages?: string[];
  version: string;
}) {
  const [state, formProps, pending] = useActionForm(action);
  const errors = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  const shared: Shared = { values: new Map(values), errors, text, optionLabels, sampleImages };
  return (
    <form {...formProps} className="flex flex-col gap-4">
      <fieldset disabled={!canWrite || pending} className="flex flex-col gap-4">
        <Fragment key={version}>
          <Fields fields={fields} prefix="" shared={shared} />
        </Fragment>
      </fieldset>
      {Object.keys(errors).length > 0 && (
        <ul role="alert" className="list-disc pl-5 text-xs text-destructive">
          {Object.entries(errors).map(([path, message]) => (
            <li key={path}>
              <code>{path}</code>: {message}
            </li>
          ))}
        </ul>
      )}
      {canWrite && (
        <div>
          <button disabled={pending} className="rounded border px-3 py-2 text-sm disabled:opacity-50">
            {pending ? text.saving : text.save}
          </button>
        </div>
      )}
      <Result state={state} />
    </form>
  );
}
