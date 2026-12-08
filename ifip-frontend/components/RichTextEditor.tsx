"use client";

import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import {
  HiOutlineBold,
  HiOutlineItalic,
  HiOutlineListBullet,
  HiOutlineNumberedList,
  HiOutlineArrowUturnLeft,
  HiOutlineArrowUturnRight,
  HiOutlineCodeBracket,
  HiOutlineTrash,
  HiOutlineArrowUp,
  HiOutlineArrowDown,
  HiOutlineLink,
  HiOutlineEye
} from "react-icons/hi2";
import {
  RiH1,
  RiH2,
  RiH3,
  RiDoubleQuotesL,
  RiTableLine,
  RiInsertRowBottom,
  RiInsertColumnRight,
  RiDeleteRow,
  RiDeleteColumn,
  RiDeleteBin7Line
} from "react-icons/ri";

interface RichTextEditorProps {
  value: string;
  onChange: (html: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  onInsertReady?: (insert: (attachment: { publicId: string; url: string; filename: string }, position?: number) => void) => void;
  onPasteImage?: (file: File, position: number) => void;
  onRemoveFlyer?: (publicId: string) => void;
  toolbarAddon?: ReactNode;
  onPreview?: (html: string) => Promise<string>;
  previewLabel?: string;
  previewKey?: string;
  readOnly?: boolean;
}

function CampaignFlyerView({ node, deleteNode, editor, getPos }: NodeViewProps) {
  const { src, alt } = node.attrs as { src: string; alt: string };
  const editable = editor.isEditable;
  const position = getPos();
  const parent = typeof position === "number" ? editor.state.doc.resolve(position) : null;
  const index = parent?.index() ?? -1;
  const canMoveUp = Boolean(parent && index > 0);
  const canMoveDown = Boolean(parent && index < parent.parent.childCount - 1);
  const move = (direction: -1 | 1) => {
    const currentPos = getPos();
    if (typeof currentPos !== "number") return;
    const resolved = editor.state.doc.resolve(currentPos);
    const siblingIndex = resolved.index() + direction;
    if (siblingIndex < 0 || siblingIndex >= resolved.parent.childCount) return;
    const sibling = resolved.parent.child(siblingIndex);
    const nextPos = direction < 0 ? currentPos - sibling.nodeSize : currentPos + sibling.nodeSize;
    editor.view.dispatch(editor.state.tr.delete(currentPos, currentPos + node.nodeSize).insert(nextPos, node));
    editor.chain().focus().setNodeSelection(nextPos).run();
  };
  return <NodeViewWrapper className="group relative my-4 mx-auto w-fit max-w-full">
    <img src={src} alt={alt} data-drag-handle={editable ? true : undefined} tabIndex={editable ? 0 : -1} onClick={(event) => { if (editable) event.currentTarget.focus(); }} onKeyDown={(event) => { if (editable && (event.key === "Backspace" || event.key === "Delete")) { event.preventDefault(); event.stopPropagation(); deleteNode(); } }} className={`block max-h-[420px] max-w-full object-contain ${editable ? "cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]" : ""}`} />
    {editable && <div className="absolute right-2 top-2 flex gap-1">
      <button type="button" title={`Move ${alt} up`} aria-label={`Move ${alt} up`} disabled={!canMoveUp} onClick={(event) => { event.stopPropagation(); move(-1); }} className="inline-flex size-9 items-center justify-center rounded-full bg-white text-slate-700 shadow-md ring-1 ring-black/10 hover:bg-slate-50 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]"><HiOutlineArrowUp className="size-4" aria-hidden="true" /></button>
      <button type="button" title={`Move ${alt} down`} aria-label={`Move ${alt} down`} disabled={!canMoveDown} onClick={(event) => { event.stopPropagation(); move(1); }} className="inline-flex size-9 items-center justify-center rounded-full bg-white text-slate-700 shadow-md ring-1 ring-black/10 hover:bg-slate-50 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]"><HiOutlineArrowDown className="size-4" aria-hidden="true" /></button>
      <button type="button" title={`Delete ${alt}`} aria-label={`Delete ${alt}`} onClick={(event) => { event.stopPropagation(); deleteNode(); }} className="inline-flex size-9 items-center justify-center rounded-full bg-white text-red-800 shadow-md ring-1 ring-black/10 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#12617e]"><HiOutlineTrash className="size-4" aria-hidden="true" /></button>
    </div>}
  </NodeViewWrapper>;
}

export default function RichTextEditor({ value, onChange, ariaLabel = "Message", onInsertReady, onPasteImage, onRemoveFlyer, toolbarAddon, onPreview, previewLabel = "Preview email", previewKey = "", readOnly = false }: RichTextEditorProps) {
  const [viewMode, setViewMode] = useState<"visual" | "html">("visual");
  const [preview, setPreview] = useState<{ source: string; html: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkHref, setLinkHref] = useState("");
  const [linkError, setLinkError] = useState("");
  const onRemoveFlyerRef = useRef(onRemoveFlyer);
  const onPasteImageRef = useRef(onPasteImage);
  const syncingExternalRef = useRef(false);
  const lastEmittedValueRef = useRef(value);
  useEffect(() => { onRemoveFlyerRef.current = onRemoveFlyer; }, [onRemoveFlyer]);
  useEffect(() => { onPasteImageRef.current = onPasteImage; }, [onPasteImage]);

  const editor = useEditor({
    editable: !readOnly,
    enableInputRules: false,
    extensions: [
      StarterKit.configure({
        link: { openOnClick: readOnly, autolink: true, linkOnPaste: true },
        heading: {
          levels: [1, 2, 3, 4],
        },
      }),
      Node.create({
        name: "campaignFlyer",
        group: "block",
        atom: true,
        selectable: true,
        draggable: true,
        addAttributes() { return { publicId: { default: null }, src: { default: null }, alt: { default: "Flyer" } }; },
        parseHTML() { return [{ tag: "img[data-campaign-flyer]", getAttrs: (element) => ({ publicId: (element as HTMLElement).getAttribute("data-campaign-flyer"), src: (element as HTMLImageElement).getAttribute("src"), alt: (element as HTMLImageElement).getAttribute("alt") }) }]; },
        renderHTML({ HTMLAttributes }) {
          const { publicId, ...imageAttributes } = HTMLAttributes;
          return ["img", mergeAttributes(imageAttributes, { "data-campaign-flyer": publicId })];
        },
        addNodeView() { return ReactNodeViewRenderer(CampaignFlyerView); },
        addKeyboardShortcuts() {
          const removeSelectedFlyer = () => {
            const { selection } = this.editor.state;
            if (!(selection instanceof NodeSelection) || selection.node.type.name !== "campaignFlyer") return false;
            return this.editor.commands.deleteRange({ from: selection.from, to: selection.to });
          };
          return { Backspace: removeSelectedFlyer, Delete: removeSelectedFlyer };
        },
      }),
      Table.configure({
        resizable: true,
        HTMLAttributes: {
          class: "tiptap-table",
        },
      }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    content: value || "<p></p>",
    immediatelyRender: false,
    editorProps: {
      handlePaste: (view, event) => {
        const image = Array.from(event.clipboardData?.items ?? [])
          .find((item) => item.kind === "file" && /^(image\/png|image\/jpeg|image\/gif|image\/webp)$/.test(item.type))
          ?.getAsFile();
        if (!image || !onPasteImageRef.current) return false;
        event.preventDefault();
        const extension = image.type === "image/jpeg" ? "jpg" : image.type.split("/")[1];
        const filename = image.name && /\.(jpe?g|png|gif|webp)$/i.test(image.name) ? image.name : `pasted-image-${Date.now()}.${extension}`;
        const position = view.state.selection instanceof NodeSelection && view.state.selection.node.type.name === "campaignFlyer"
          ? view.state.selection.to : view.state.selection.from;
        onPasteImageRef.current(new File([image], filename, { type: image.type }), position);
        return true;
      },
      attributes: {
        "aria-label": ariaLabel,
        class:
          `${readOnly ? "max-h-[500px]" : "min-h-[260px] max-h-[500px]"} overflow-y-auto px-4 py-3 focus:outline-none text-slate-800 text-sm leading-relaxed prose prose-slate max-w-none font-sans`,
      },
    },
    onUpdate: ({ editor, transaction }) => {
      if (syncingExternalRef.current) return;
      const before = new Set<string>();
      const after = new Set<string>();
      transaction.before.descendants((node) => { if (node.type.name === "campaignFlyer" && node.attrs.publicId) before.add(node.attrs.publicId as string); });
      editor.state.doc.descendants((node) => { if (node.type.name === "campaignFlyer" && node.attrs.publicId) after.add(node.attrs.publicId as string); });
      for (const id of before) if (!after.has(id)) onRemoveFlyerRef.current?.(id);
      const html = editor.getHTML();
      lastEmittedValueRef.current = html;
      onChange(html);
    },
  });

  // Apply campaign switches and resets even if the editor still has focus.
  useEffect(() => {
    if (!editor || value === lastEmittedValueRef.current) return;
    lastEmittedValueRef.current = value;
    if (value === editor.getHTML()) return;
    syncingExternalRef.current = true;
    try { editor.commands.setContent(value || "<p></p>"); }
    finally { syncingExternalRef.current = false; }
  }, [value, editor]);

  useEffect(() => {
    if (!editor || !onInsertReady) return;
    onInsertReady((attachment, pastePosition) => {
      const selection = editor.state.selection;
      const position = pastePosition ?? (selection instanceof NodeSelection && selection.node.type.name === "campaignFlyer" ? selection.to : selection.from);
      const content = [
        { type: "campaignFlyer", attrs: { publicId: attachment.publicId, src: attachment.url, alt: attachment.filename } },
        { type: "paragraph" },
      ];
      if (position <= 1) content.unshift({ type: "paragraph" });
      editor.chain().focus().insertContentAt(position, content).run();
    });
  }, [editor, onInsertReady]);

  if (!editor) {
    return (
      <div className="border border-slate-200 rounded-xl p-4 min-h-[260px] flex items-center justify-center text-xs text-slate-400">
        Loading rich text editor...
      </div>
    );
  }

  if (readOnly) return <div className="overflow-hidden rounded-lg border border-slate-200 bg-white"><EditorContent editor={editor} /></div>;

  const addTable = () => {
    editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
  };

  const saveLink = () => {
    const href = linkHref.trim();
    if (!/^(https?:\/\/|mailto:)/i.test(href)) { setLinkError("Use a full https://, http://, or mailto: link."); return; }
    try {
      const url = new URL(href);
      if (!((url.protocol === "http:" || url.protocol === "https:") && url.hostname) && !(url.protocol === "mailto:" && url.pathname.includes("@"))) throw new Error("Invalid link");
    } catch { setLinkError("Enter a valid link."); return; }
    if (editor.state.selection.empty) editor.chain().focus().insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    setLinkOpen(false); setLinkError("");
  };

  const showPreview = async () => {
    if (!onPreview) return;
    const source = `${previewKey}\0${value}`;
    setPreviewLoading(true);
    setPreviewError("");
    try { setPreview({ source, html: await onPreview(value) }); }
    catch (reason) { setPreviewError(reason instanceof Error ? reason.message : "Could not load the email preview."); }
    finally { setPreviewLoading(false); }
  };

  return (
    <div className="border border-slate-200 rounded-xl bg-white shadow-xs focus-within:border-sky-500 focus-within:ring-1 focus-within:ring-sky-500 transition-all relative">
      <div className="relative z-10 bg-slate-50/95 border-b border-slate-200 p-1.5 sm:p-2 flex flex-wrap items-center justify-between gap-1 select-none text-xs rounded-t-xl shadow-xs">
        <div className="flex flex-wrap items-center gap-1">
          {/* Headings */}
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
            className={`p-1.5 rounded hover:bg-white transition-colors ${
              editor.isActive("heading", { level: 1 }) ? "bg-white font-bold text-[#000666] shadow-xs" : "text-slate-600"
            }`}
            title="Heading 1"
          >
            <RiH1 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            className={`p-1.5 rounded hover:bg-white transition-colors ${
              editor.isActive("heading", { level: 2 }) ? "bg-white font-bold text-[#000666] shadow-xs" : "text-slate-600"
            }`}
            title="Heading 2"
          >
            <RiH2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
            className={`p-1.5 rounded hover:bg-white transition-colors ${
              editor.isActive("heading", { level: 3 }) ? "bg-white font-bold text-[#000666] shadow-xs" : "text-slate-600"
            }`}
            title="Heading 3"
          >
            <RiH3 className="w-4 h-4" />
          </button>

          <span className="w-[1px] h-4 bg-slate-300 mx-1" />

          {/* Formats */}
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBold().run()}
            className={`p-1.5 rounded hover:bg-white transition-colors ${
              editor.isActive("bold") ? "bg-white font-bold text-[#000666] shadow-xs" : "text-slate-600"
            }`}
            title="Bold (Ctrl+B)"
          >
            <HiOutlineBold className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleItalic().run()}
            className={`p-1.5 rounded hover:bg-white transition-colors ${
              editor.isActive("italic") ? "bg-white font-bold text-[#000666] shadow-xs" : "text-slate-600"
            }`}
            title="Italic (Ctrl+I)"
          >
            <HiOutlineItalic className="w-4 h-4" />
          </button>
          <button type="button" title="Insert or edit link" aria-label="Insert or edit link" aria-expanded={linkOpen} onClick={() => { setLinkHref((editor.getAttributes("link").href as string | undefined) ?? ""); setLinkError(""); setLinkOpen((current) => !current); }} className={`rounded p-1.5 hover:bg-white ${editor.isActive("link") ? "bg-white text-[#000666] shadow-xs" : "text-slate-600"}`}><HiOutlineLink className="size-4" aria-hidden="true" /></button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
            className={`p-1.5 rounded hover:bg-white transition-colors ${
              editor.isActive("blockquote") ? "bg-white font-bold text-[#000666] shadow-xs" : "text-slate-600"
            }`}
            title="Quote / Highlight Card"
          >
            <RiDoubleQuotesL className="w-4 h-4" />
          </button>

          <span className="w-[1px] h-4 bg-slate-300 mx-1" />

          {/* Lists */}
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            className={`p-1.5 rounded hover:bg-white transition-colors ${
              editor.isActive("bulletList") ? "bg-white font-bold text-[#000666] shadow-xs" : "text-slate-600"
            }`}
            title="Bullet List"
          >
            <HiOutlineListBullet className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            className={`p-1.5 rounded hover:bg-white transition-colors ${
              editor.isActive("orderedList") ? "bg-white font-bold text-[#000666] shadow-xs" : "text-slate-600"
            }`}
            title="Numbered List"
          >
            <HiOutlineNumberedList className="w-4 h-4" />
          </button>

          <span className="w-[1px] h-4 bg-slate-300 mx-1" />

          {/* Table Tools */}
          <button
            type="button"
            onClick={addTable}
            className="p-1.5 rounded hover:bg-white text-slate-600 transition-colors flex items-center gap-1"
            title="Insert Table (or paste directly from Google Docs)"
          >
            <RiTableLine className="w-4 h-4 text-[#000666]" />
            <span className="text-[10px] font-bold text-[#000666]">Table</span>
          </button>

          {editor.isActive("table") && (
            <div className="flex items-center gap-0.5 bg-white border border-slate-200 rounded px-1 py-0.5 shadow-xs">
              <button
                type="button"
                onClick={() => editor.chain().focus().addRowAfter().run()}
                className="p-1 text-slate-600 hover:text-[#000666] hover:bg-slate-100 rounded"
                title="Add Row Below"
              >
                <RiInsertRowBottom className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().addColumnAfter().run()}
                className="p-1 text-slate-600 hover:text-[#000666] hover:bg-slate-100 rounded"
                title="Add Column Right"
              >
                <RiInsertColumnRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().deleteRow().run()}
                className="p-1 text-rose-500 hover:bg-rose-50 rounded"
                title="Delete Row"
              >
                <RiDeleteRow className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().deleteColumn().run()}
                className="p-1 text-rose-500 hover:bg-rose-50 rounded"
                title="Delete Column"
              >
                <RiDeleteColumn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().deleteTable().run()}
                className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                title="Delete Entire Table"
              >
                <RiDeleteBin7Line className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <span className="w-[1px] h-4 bg-slate-300 mx-1" />

          {/* Undo/Redo */}
          <button
            type="button"
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            className="p-1.5 rounded hover:bg-white text-slate-500 disabled:opacity-30"
            title="Undo (Ctrl+Z)"
          >
            <HiOutlineArrowUturnLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            className="p-1.5 rounded hover:bg-white text-slate-500 disabled:opacity-30"
            title="Redo (Ctrl+Y)"
          >
            <HiOutlineArrowUturnRight className="w-4 h-4" />
          </button>
        </div>

        {toolbarAddon}
        {onPreview && <button type="button" onClick={() => void showPreview()} disabled={previewLoading} aria-controls="rich-text-email-preview" className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"><HiOutlineEye className="size-4" aria-hidden="true" />{previewLoading ? "Loading…" : preview ? "Refresh preview" : previewLabel}</button>}
        {/* View Toggle */}
        <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg p-0.5">
          <button
            type="button"
            onClick={() => setViewMode("visual")}
            className={`px-2 py-1 rounded text-[10px] font-bold flex items-center gap-1 transition-all ${
              viewMode === "visual" ? "bg-[#000666] text-white" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            <HiOutlineEye className="w-3.5 h-3.5" /> Visual Docs
          </button>
          <button
            type="button"
            onClick={() => setViewMode("html")}
            className={`px-2 py-1 rounded text-[10px] font-bold flex items-center gap-1 transition-all ${
              viewMode === "html" ? "bg-[#000666] text-white" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            <HiOutlineCodeBracket className="w-3.5 h-3.5" /> Source HTML
          </button>
        </div>
      </div>

      {linkOpen && <div className="flex flex-wrap items-end gap-2 border-b border-slate-200 bg-white px-3 py-2 text-xs">
        <label className="min-w-48 flex-1 space-y-1 font-medium text-slate-700">Link URL
          <input autoFocus type="text" inputMode="url" value={linkHref} onChange={(event) => { setLinkHref(event.target.value); setLinkError(""); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); saveLink(); } else if (event.key === "Escape") setLinkOpen(false); }} placeholder="https://example.com" className="block min-h-9 w-full rounded border border-slate-300 px-2 font-normal focus-visible:outline-2 focus-visible:outline-[#12617e]" />
        </label>
        <button type="button" onClick={saveLink} className="min-h-9 rounded bg-[#101f3f] px-3 font-semibold text-white">Apply link</button>
        {editor.isActive("link") && <button type="button" onClick={() => { editor.chain().focus().extendMarkRange("link").unsetLink().run(); setLinkOpen(false); }} className="min-h-9 rounded border border-slate-300 px-3 font-semibold text-slate-700">Remove link</button>}
        <button type="button" onClick={() => setLinkOpen(false)} className="min-h-9 rounded border border-slate-300 px-3 font-semibold text-slate-700">Cancel</button>
        {linkError && <span role="alert" className="w-full text-red-700">{linkError}</span>}
      </div>}

      {/* Helper notice */}
      <div className="bg-sky-50/50 border-b border-sky-100/80 px-3 py-1.5 text-[11px] text-sky-800 flex items-center justify-between">
        <span>
          💡 <strong>Tip:</strong> You can copy directly from <strong>Google Docs / Word</strong> and paste (<kbd className="bg-white border border-sky-200 px-1 py-0.5 rounded text-[10px] font-mono">Ctrl+V</kbd>) here — all tables, bold headings, and lists are automatically formatted.
        </span>
      </div>

      {/* Editor Content Body */}
      {viewMode === "visual" ? (
        <div className="tiptap-wrapper rounded-b-xl overflow-hidden">
          <EditorContent editor={editor} />
        </div>
      ) : (
        <textarea
          aria-label={`${ariaLabel} HTML source`}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            if (editor) {
              editor.commands.setContent(e.target.value);
            }
          }}
          className="w-full min-h-[260px] p-4 font-mono text-xs text-slate-800 focus:outline-none resize-y rounded-b-xl"
          placeholder="Raw HTML / Markdown source..."
        />
      )}
      {onPreview && (previewLoading || previewError || preview) && <section id="rich-text-email-preview" aria-label="Email preview" className="space-y-2 border-t border-slate-200 p-3">
        {previewLoading && <p role="status" className="text-sm text-slate-600">Loading email preview…</p>}
        {previewError && <p role="alert" className="text-sm text-red-700">{previewError}</p>}
        {preview && preview.source !== `${previewKey}\0${value}` && <p role="status" className="text-sm text-amber-800">Content changed. Refresh the preview to see the latest version.</p>}
        {preview && preview.source === `${previewKey}\0${value}` && <iframe title={`${ariaLabel} email preview`} sandbox="" srcDoc={preview.html} className="h-[600px] w-full rounded-lg border border-slate-200 bg-white" />}
      </section>}
    </div>
  );
}
