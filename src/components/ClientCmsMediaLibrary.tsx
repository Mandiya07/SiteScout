import React, { useRef, useState } from "react";
import {
  Image as ImageIcon,
  Upload,
  Trash2,
  Check,
  AlertCircle,
  Plus,
  FolderOpen,
  Sparkles,
  ExternalLink
} from "lucide-react";
import { CmsMediaAsset, CmsMediaFolder } from "../types";
import {
  ALLOWED_CMS_IMAGE_TYPES,
  MAX_CMS_DATA_URI_BYTES,
  MAX_CMS_MEDIA_SIZE_BYTES
} from "../lib/cmsModules";

interface ClientCmsMediaLibraryProps {
  mediaLibrary: CmsMediaAsset[];
  disabled?: boolean;
  onUploadMedia: (input: {
    fileName: string;
    fileType: string;
    fileSize: number;
    urlOrDataUri: string;
    folder: CmsMediaFolder;
    alt?: string;
  }) => Promise<{ ok: boolean; deduplicated?: boolean; asset?: CmsMediaAsset; error?: string }>;
  onDeleteMedia: (assetId: string) => Promise<{ ok: boolean; error?: string }>;
  onSelectForTarget?: (asset: CmsMediaAsset, target: "hero" | "about" | "gallery") => void;
}

const FOLDERS: { id: "all" | CmsMediaFolder; label: string }[] = [
  { id: "all", label: "All Media" },
  { id: "hero", label: "Hero Banner" },
  { id: "gallery", label: "Gallery" },
  { id: "services", label: "Services" },
  { id: "catalog", label: "Menu / Products" },
  { id: "team", label: "Team & Projects" },
  { id: "general", label: "General" }
];

export default function ClientCmsMediaLibrary({
  mediaLibrary,
  disabled = false,
  onUploadMedia,
  onDeleteMedia,
  onSelectForTarget
}: ClientCmsMediaLibraryProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<"all" | CmsMediaFolder>("all");
  const [uploadFolder, setUploadFolder] = useState<CmsMediaFolder>("gallery");
  const [urlInput, setUrlInput] = useState("");
  const [altInput, setAltInput] = useState("");
  const [uploading, setUploading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [confirmDeleteAsset, setConfirmDeleteAsset] = useState<CmsMediaAsset | null>(null);
  const [previewAsset, setPreviewAsset] = useState<CmsMediaAsset | null>(null);

  const filteredAssets =
    selectedFolder === "all"
      ? mediaLibrary
      : mediaLibrary.filter((a) => a.folder === selectedFolder);

  const handleFilePick = async (file: File | null | undefined) => {
    if (!file || disabled) return;
    setStatusMessage(null);

    if (/\.svgz?$/i.test(file.name) || file.type === "image/svg+xml") {
      setStatusMessage({
        type: "error",
        text: "SVG uploads are disabled for security. Please choose a PNG, JPEG, or WebP image."
      });
      return;
    }

    if (!(ALLOWED_CMS_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setStatusMessage({
        type: "error",
        text: `Unsupported file type (${file.type || "unknown"}). Please upload a PNG, JPEG, or WebP image.`
      });
      return;
    }

    if (file.size <= 0 || file.size > MAX_CMS_DATA_URI_BYTES) {
      setStatusMessage({
        type: "error",
        text: `File "${file.name}" is ${(file.size / 1024).toFixed(0)}KB. Direct image uploads must be 512KB or smaller (or paste an HTTPS image link up to 2MB).`
      });
      return;
    }

    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Could not read file."));
        reader.readAsDataURL(file);
      });

      const res = await onUploadMedia({
        fileName: file.name,
        fileType: file.type,
        fileSize: file.size,
        urlOrDataUri: dataUrl,
        folder: uploadFolder,
        alt: altInput.trim() || file.name.replace(/\.[a-z0-9]+$/i, "")
      });

      if (!res.ok) {
        setStatusMessage({ type: "error", text: res.error || "Image upload failed." });
      } else if (res.deduplicated) {
        setStatusMessage({
          type: "info",
          text: `Existing identical image "${res.asset?.fileName}" was reused automatically to prevent duplicates.`
        });
      } else {
        setStatusMessage({
          type: "success",
          text: `"${res.asset?.fileName}" uploaded and ready to insert into any section.`
        });
        setAltInput("");
      }
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to read image file." });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleAddExternalUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled || !urlInput.trim()) return;
    setStatusMessage(null);
    setUploading(true);
    try {
      const cleanUrl = urlInput.trim();
      const guessedName = cleanUrl.split("/").pop()?.split("?")[0] || "image.jpg";
      if (/\.svgz?$/i.test(guessedName) || /\.svgz?(\?|$)/i.test(cleanUrl)) {
        setStatusMessage({
          type: "error",
          text: "External SVG links are disabled for security. Please use a PNG, JPEG, or WebP image link."
        });
        return;
      }

      const fileName = /\.(png|jpe?g|webp)$/i.test(guessedName) ? guessedName : "external-photo.jpg";
      const lowerUrl = cleanUrl.split("?")[0].toLowerCase();
      const fileType = lowerUrl.endsWith(".png")
        ? "image/png"
        : lowerUrl.endsWith(".webp")
          ? "image/webp"
          : "image/jpeg";

      const res = await onUploadMedia({
        fileName,
        fileType,
        fileSize: Math.min(1024, MAX_CMS_MEDIA_SIZE_BYTES),
        urlOrDataUri: cleanUrl,
        folder: uploadFolder,
        alt: altInput.trim() || "Website media image"
      });

      if (!res.ok) {
        setStatusMessage({ type: "error", text: res.error || "Could not add image URL." });
      } else if (res.deduplicated) {
        setStatusMessage({
          type: "info",
          text: `Existing asset "${res.asset?.fileName}" already uses this image.`
        });
        setUrlInput("");
      } else {
        setStatusMessage({
          type: "success",
          text: `Added "${res.asset?.fileName}" to ${uploadFolder}.`
        });
        setUrlInput("");
        setAltInput("");
      }
    } finally {
      setUploading(false);
    }
  };

  const executeConfirmedDelete = async () => {
    if (!confirmDeleteAsset) return;
    const target = confirmDeleteAsset;
    setConfirmDeleteAsset(null);
    const res = await onDeleteMedia(target.id);
    if (!res.ok) {
      setStatusMessage({ type: "error", text: res.error || "Could not delete image." });
    } else {
      setStatusMessage({ type: "success", text: `Removed "${target.fileName}" from your media library.` });
    }
  };

  return (
    <div className="space-y-5">
      {/* Upload & URL Bar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Upload className="h-4 w-4 text-blue-600" /> Upload Image or Add Verified URL
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Supports PNG, JPEG, or WebP (max 512KB file upload or HTTPS link up to 2MB). Duplicate files are automatically reused.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={uploadFolder}
              disabled={disabled}
              onChange={(e) => setUploadFolder(e.target.value as CmsMediaFolder)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="hero">Folder: Hero Banner</option>
              <option value="gallery">Folder: Gallery</option>
              <option value="services">Folder: Services</option>
              <option value="catalog">Folder: Menu / Products</option>
              <option value="team">Folder: Team &amp; Projects</option>
              <option value="general">Folder: General</option>
            </select>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => handleFilePick(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={disabled || uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              {uploading ? "Uploading..." : "Choose File"}
            </button>
          </div>
        </div>

        <form onSubmit={handleAddExternalUrl} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <input
            type="url"
            disabled={disabled}
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="Or paste HTTPS image link (https://...)"
            className="sm:col-span-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
          />
          <input
            type="text"
            disabled={disabled}
            value={altInput}
            onChange={(e) => setAltInput(e.target.value)}
            placeholder="Image caption / alt text (optional)"
            className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={disabled || uploading || !urlInput.trim()}
            className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> Add URL
          </button>
        </form>

        {statusMessage && (
          <div
            className={`p-2.5 rounded-xl text-xs font-medium flex items-center gap-2 ${
              statusMessage.type === "error"
                ? "bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900"
                : statusMessage.type === "info"
                  ? "bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900"
                  : "bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900"
            }`}
          >
            {statusMessage.type === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : (
              <Check className="h-4 w-4 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}
      </div>

      {/* Folder Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {FOLDERS.map((folder) => {
          const count =
            folder.id === "all"
              ? mediaLibrary.length
              : mediaLibrary.filter((a) => a.folder === folder.id).length;
          return (
            <button
              key={folder.id}
              type="button"
              onClick={() => setSelectedFolder(folder.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                selectedFolder === folder.id
                  ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>{folder.label}</span>
              <span className="opacity-70 font-mono text-[10px]">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Media Grid */}
      {filteredAssets.length === 0 ? (
        <div className="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-1">
          <ImageIcon className="h-7 w-7 mx-auto text-slate-400" />
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">No images in this folder yet.</p>
          <p className="text-[11px] text-slate-500">Upload a file or paste an HTTPS image link above to add assets.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredAssets.map((asset) => (
            <div
              key={asset.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden flex flex-col justify-between shadow-2xs"
            >
              <button
                type="button"
                onClick={() => setPreviewAsset(asset)}
                className="aspect-video w-full bg-slate-100 dark:bg-slate-900 overflow-hidden cursor-pointer relative group"
              >
                <img
                  src={asset.url}
                  alt={asset.alt || asset.fileName}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-900/75 text-white text-[10px] font-semibold uppercase">
                  {asset.folder}
                </span>
              </button>

              <div className="p-3 space-y-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate" title={asset.fileName}>
                    {asset.alt || asset.fileName}
                  </p>
                  <p className="text-[10px] text-slate-500 truncate">
                    {asset.fileName} {asset.fileSize > 0 ? `• ${(asset.fileSize / 1024).toFixed(0)} KB` : ""}
                  </p>
                </div>

                {onSelectForTarget && !disabled && (
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => onSelectForTarget(asset, "hero")}
                      className="px-2 py-1 rounded bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 text-[10px] font-semibold cursor-pointer"
                    >
                      Set Hero
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectForTarget(asset, "about")}
                      className="px-2 py-1 rounded bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 text-[10px] font-semibold cursor-pointer"
                    >
                      Set About
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectForTarget(asset, "gallery")}
                      className="px-2 py-1 rounded bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold cursor-pointer"
                    >
                      + Gallery
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setPreviewAsset(asset)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                  >
                    <ExternalLink className="h-3 w-3" /> Preview
                  </button>
                  {!disabled && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAsset(asset)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 hover:text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" /> Delete
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Confirmation Dialog for Media Deletion */}
      {confirmDeleteAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-sm w-full p-5 shadow-2xl space-y-3 text-left">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Trash2 className="h-4 w-4 text-rose-600" /> Confirm Image Removal
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Remove <strong>{confirmDeleteAsset.fileName}</strong> from the media library? Any website section currently displaying it should be updated before publishing.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteAsset(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeConfirmedDelete}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Image Preview Modal */}
      {previewAsset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
          onClick={() => setPreviewAsset(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full p-4 shadow-2xl space-y-3 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="h-4 w-4 text-blue-600 shrink-0" />
                <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {previewAsset.alt || previewAsset.fileName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAsset(null)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-950 max-h-[60vh] flex items-center justify-center">
              <img src={previewAsset.url} alt={previewAsset.alt || previewAsset.fileName} className="max-h-[60vh] w-auto object-contain" />
            </div>
            <p className="text-[11px] text-slate-500 font-mono truncate">{previewAsset.url}</p>
          </div>
        </div>
      )}
    </div>
  );
}
