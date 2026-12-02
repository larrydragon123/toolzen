import { useState, useRef } from 'preact/hooks';
import { compressPdf, type CompressionLevel } from '../utils/compressPdf';
import type { Lang } from '../i18n';
import { toolAnalytics } from '../utils/toolAnalytics';

const track = toolAnalytics('pdf-compress');

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function PdfCompress({ lang }: { lang: Lang }) {
  const zh = lang === 'zh';
  const [file, setFile] = useState<File | null>(null);
  const [level, setLevel] = useState<CompressionLevel>('standard');
  const [processing, setProcessing] = useState(false);
  const [compressed, setCompressed] = useState<Blob | null>(null);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelected = (files: FileList | null) => {
    if (processing || !files?.length) return;
    const f = files[0];
    if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
      setFile(f);
      setCompressed(null);
      setError('');
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleCompress = async () => {
    if (!file || processing) return;
    track('tool_start', level);
    setProcessing(true);
    setError('');
    setCompressed(null);
    try {
      const result = await compressPdf(file, level);
      setCompressed(result);
      const sizeChange = result.size < file.size ? 'smaller' : 'same';
      track('tool_complete', level, { size_change: sizeChange });
    } catch (err) {
      console.error('Compression failed:', err);
      track('tool_error', level, { error_type: 'pdf_processing' });
      setError(zh ? '压缩失败，请检查 PDF 能否打开或是否有密码保护。' : 'Failed to compress PDF. The file may be corrupted or encrypted.');
    } finally {
      setProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!compressed || !file) return;
    const url = URL.createObjectURL(compressed);
    const a = document.createElement('a');
    a.href = url;
    const baseName = file.name.replace(/\.pdf$/i, '');
    a.download = compressed === file ? file.name : `${baseName}_compressed.pdf`;
    a.click();
    track('download_click', level);
    URL.revokeObjectURL(url);
  };

  const saved = compressed && file ? file.size - compressed.size : 0;
  const percent = file && saved ? saved / file.size * 100 : 0;
  const reduction = percent < 0.1 ? '<0.1' : Number(percent.toFixed(1));
  const levels: { value: CompressionLevel; label: string; desc: string }[] = [
    { value: 'basic', label: zh ? '基础' : 'Basic', desc: zh ? '整理 PDF 结构，保留原图画质。' : 'Compact the PDF structure and keep original image quality.' },
    { value: 'standard', label: zh ? '标准' : 'Standard', desc: zh ? '适度压缩照片和扫描图，保留更多细节。' : 'Compress photos and scans while retaining more detail.' },
    { value: 'extreme', label: zh ? '极限' : 'Extreme', desc: zh ? '进一步降低图片分辨率和画质，细小文字可能变模糊。' : 'Reduce image resolution and quality further. Fine print in scans may blur.' },
  ];

  const handleDropArea = (e: DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer?.files) {
      handleFileSelected(e.dataTransfer.files);
    }
  };

  const handleDragOverArea = (e: DragEvent) => {
    e.preventDefault();
  };

  const handleFileInputClick = () => {
    if (!processing) fileInputRef.current?.click();
  };

  return (
    <div class="space-y-6">
      {/* File input area */}
      <div
        class="border-2 border-dashed border-gray-300 rounded-xl p-8 text-center cursor-pointer hover:border-zen-500 hover:bg-zen-50/50 transition-colors"
        onClick={handleFileInputClick}
        onDrop={handleDropArea}
        onDragOver={handleDragOverArea}
      >
        <input
          ref={fileInputRef}
          type="file"
          disabled={processing}
          accept=".pdf"
          onChange={(e) => handleFileSelected((e.target as HTMLInputElement).files)}
          class="hidden"
        />
        <div class="text-4xl mb-3">📄</div>
        <p class="text-gray-600 text-sm mb-1">{zh ? '点击选择 PDF 文件，或将文件拖到这里' : 'Click to select a PDF file, or drag and drop it here'}</p>
        <p class="text-gray-400 text-xs">{zh ? '仅支持 .pdf 文件' : 'Accepts .pdf files only'}</p>
      </div>

      {/* Selected file info */}
      {file && (
        <div class="p-4 bg-gray-50 rounded-lg border border-gray-200">
          <div class="flex items-center justify-between mb-3">
            <div class="flex items-center gap-3 min-w-0">
              <span class="text-xl">📄</span>
              <div class="min-w-0">
                <div class="text-sm font-medium text-gray-800 truncate">{file.name}</div>
                <div class="text-xs text-gray-500">{zh ? '原始大小：' : 'Original size:'} {formatSize(file.size)}</div>
              </div>
            </div>
            <button
              onClick={handleFileInputClick}
              class="px-3 py-1 text-xs rounded-lg text-zen-500 hover:bg-zen-50 font-medium shrink-0"
            >{zh ? '更换文件' : 'Change File'}</button>
          </div>

          {/* Compression level selector */}
          <div>
            <label class="text-sm font-medium text-gray-700 mb-2 block">{zh ? '压缩等级' : 'Compression Level'}</label>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {levels.map((l) => (
                <label
                  key={l.value}
                  class={`p-3 rounded-lg border-2 cursor-pointer transition-colors ${
                    level === l.value
                      ? 'border-zen-500 bg-zen-50'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="compressLevel"
                    value={l.value}
                    checked={level === l.value}
                    disabled={processing}
                    onChange={() => { setLevel(l.value); setCompressed(null); setError(''); }}
                    class="sr-only"
                  />
                  <div class="text-sm font-medium text-gray-800">{l.label}</div>
                  <div class="text-xs text-gray-500 mt-0.5">{l.desc}</div>
                </label>
              ))}
            </div>
          </div>

          {/* Error */}
          {error && (
            <div class="mt-3 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600">{error}</div>
          )}

          {/* Compress button */}
          <button
            onClick={handleCompress}
            disabled={processing}
            class="mt-4 px-6 py-2 bg-zen-500 text-white rounded-lg text-sm font-medium hover:bg-zen-600 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {processing ? (zh ? '处理中…' : 'Processing...') : (zh ? '压缩 PDF' : 'Compress PDF')}
          </button>
        </div>
      )}

      {/* Processing state */}
      {processing && (
        <div class="flex items-center gap-2 text-zen-500 text-sm">
          <svg class="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          {zh ? '正在压缩…' : 'Compressing...'}
        </div>
      )}

      {/* Result */}
      {compressed && file && !processing && (
        <div role="status" class={`p-4 border rounded-xl ${saved ? 'bg-green-50 border-green-200' : 'bg-gray-50 border-gray-200'}`}>
          <div class="flex items-center justify-between gap-3">
            <div>
              <div class="text-sm font-medium text-gray-800">
                {saved ? (zh ? '压缩完成' : 'Compression complete!') : (zh ? '当前档位未能进一步缩小文件' : 'This level could not reduce the file size.')}
              </div>
              <div class="text-xs text-gray-600 mt-0.5">
                {saved
                  ? `${formatSize(file.size)} → ${formatSize(compressed.size)} · ${zh ? '节省' : 'Saved'} ${formatSize(saved)} (${reduction}%)`
                  : (zh ? '已保留原文件。' : 'Your original file has been kept.')}
              </div>
            </div>
            <button
              onClick={handleDownload}
              class="px-4 py-2 bg-green-500 text-white rounded-lg text-sm font-medium hover:bg-green-600"
            >{saved ? (zh ? '下载' : 'Download') : (zh ? '下载原文件' : 'Download original')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
