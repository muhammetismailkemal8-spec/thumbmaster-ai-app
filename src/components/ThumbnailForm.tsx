import React, { useState, useRef } from 'react';
import { Upload, Sparkles, X, Flame } from 'lucide-react';
import { VideoInput } from '../types';
import { MAX_SOURCE_IMAGE_BYTES, MAX_UPLOAD_IMAGE_BYTES, measureThumbnail, sampleLuma } from '../utils/thumbnail-measurements';
import { ImageMeasurementDetails } from './ImageMeasurementDetails';
import { useLanguage } from '../context/LanguageContext';

interface ThumbnailFormProps {
  onSubmit: (data: VideoInput) => void;
  isLoading: boolean;
  organizing?:boolean;
  onCancel?:()=>void;
}

const MAX_IMAGE_WIDTH = 1600;
const MAX_IMAGE_HEIGHT = 900;

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The image could not be read.'));
    reader.readAsDataURL(blob);
  });

async function prepareImageForUpload(file: File) {
  const source = await measureThumbnail(file, 'source_image');
  const { image } = source;

  try {
    const scale = Math.min(1, MAX_IMAGE_WIDTH / image.width, MAX_IMAGE_HEIGHT / image.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));

    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing is unavailable in this browser.');

    context.fillStyle = '#000000';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    // Preserve fine edges in light, opaque sources without passing untrusted
    // metadata through. Cap lossless payloads to protect local history space.
    if (file.type === 'image/png' && file.size <= 512 * 1024) {
      const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (png && png.size <= 256 * 1024) {
        const processed = await measureThumbnail(png, 'processed_image');
        processed.image.close();
        return {dataUrl: await blobToDataUrl(png), findings:[...source.findings,...processed.findings], luma:sampleLuma(canvas)};
      }
    }
    for (const quality of [0.94, 0.88, 0.8, 0.7, 0.6]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= MAX_UPLOAD_IMAGE_BYTES) {
        const processed = await measureThumbnail(blob, 'processed_image');
        processed.image.close();
        return {
          dataUrl: await blobToDataUrl(blob),
          findings: [...source.findings, ...processed.findings],
          luma: sampleLuma(canvas),
        };
      }
    }

    throw new Error('The image is still too large after optimization.');
  } finally {
    image.close();
  }
}

export const ThumbnailForm: React.FC<ThumbnailFormProps> = ({ onSubmit, isLoading, organizing, onCancel }) => {
  const { t } = useLanguage();

  const DEMO_PRESETS = [
    {
      title: t.presetDemo1Title,
      topic: t.presetDemo1Topic,
      category: t.catFinance,
      audience: 'Entrepreneurs & Developers',
    },
    {
      title: t.presetDemo2Title,
      topic: t.presetDemo2Topic,
      category: t.catGaming,
      audience: 'Youth & Gamers',
    },
    {
      title: t.presetDemo3Title,
      topic: t.presetDemo3Topic,
      category: t.catEducation,
      audience: 'Students & Career Changers',
    },
  ];

  const [videoTitle, setVideoTitle] = useState('');
  const [videoTopic, setVideoTopic] = useState('');
  const [videoContext, setVideoContext] = useState('');
  const [category, setCategory] = useState(t.catTech);
  const [targetAudience, setTargetAudience] = useState('General YouTube Audience');
  // These match the server's UTF-16 limits. Keep the full draft editable when
  // a paste exceeds the limit instead of analyzing a silently shortened title.
  const tooLong = [
    { id: 'video-title', label: t.field1Label, value: videoTitle, limit: 300 },
    { id: 'video-topic', label: t.field2Label, value: videoTopic, limit: 2000 },
    { id: 'video-context', label: 'Video context', value: videoContext, limit: 4000 },
    { id: 'target-audience', label: t.audienceLabel, value: targetAudience, limit: 200 },
  ].find(field => field.value.trim().length > field.limit);
  const [preparedImage, setPreparedImage] = useState<Awaited<ReturnType<typeof prepareImageForUpload>>>();
  const thumbnailImage = preparedImage?.dataUrl ?? null;
  const uploadVersion = useRef(0);

  const [uploadError, setUploadError] = useState('');
  const [processing, setProcessing] = useState(false);
  const uploadButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const processImageFile = async (file: File) => {
    if (isLoading) return;
    const version = ++uploadVersion.current;
    setPreparedImage(undefined);
    setUploadError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
    setProcessing(false);
    if (file.size > MAX_SOURCE_IMAGE_BYTES) {
      setUploadError(t.alertMax10mb);
      uploadButton.current?.focus();
      return;
    }
    try {
      setProcessing(true);
      const prepared = await prepareImageForUpload(file);
      if (version === uploadVersion.current) {
        setPreparedImage(prepared);
        requestAnimationFrame(() => removeButton.current?.focus());
      }
    } catch {
      if (version === uploadVersion.current) {
        setUploadError(t.imageReadFailed);
        uploadButton.current?.focus();
      }
    } finally {
      if (version === uploadVersion.current) setProcessing(false);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processImageFile(file);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processImageFile(file);
    }
  };

  const applyPreset = (preset: (typeof DEMO_PRESETS)[0]) => {
    setVideoTitle(preset.title);
    setVideoTopic(preset.topic);
    setVideoContext('');
    setCategory(preset.category);
    setTargetAudience(preset.audience);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || processing || tooLong) return;
    if (!videoTitle.trim() || !videoTopic.trim()) {
      alert(t.alertFillFields);
      return;
    }

    if (!thumbnailImage) {
      setUploadError(t.alertUploadImage);
      uploadButton.current?.focus();
      return;
    }

    onSubmit({
      videoTitle,
      videoTopic,
      videoContext: videoContext.trim() || undefined,
      category,
      targetAudience,
      hasOwnThumbnail: true,
      thumbnailImage,
      imageMeasurementFindings: preparedImage?.findings,
    });
  };

  return (
    <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-6 sm:p-8 shadow-xl max-w-4xl mx-auto space-y-6">
      {/* Header & Presets */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center space-x-2">
            <Sparkles className="w-5 h-5 text-rose-500" />
            <span>{t.formTitle}</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">{t.formSubtitle}</p>
        </div>

        {/* Preset Selector */}
        <div className="flex items-center space-x-2">
          <span className="text-xs text-slate-400 flex items-center space-x-1">
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            <span>{t.presetsLabel}</span>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {DEMO_PRESETS.map((p, idx) => (
              <button
                key={idx}
                type="button"
                disabled={isLoading}
                onClick={() => applyPreset(p)}
                className="text-[11px] px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors border border-slate-700 cursor-pointer"
              >
                {p.category}
              </button>
            ))}
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Basic Info Section */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Video Title */}
          <div className="space-y-2 md:col-span-2">
            <label htmlFor="video-title" className="block text-xs font-semibold text-slate-200 uppercase tracking-wider">
              {t.field1Label} <span className="text-rose-400">*</span>
            </label>
            <input id="video-title" disabled={isLoading}
              type="text"
              value={videoTitle}
              onChange={(e) => setVideoTitle(e.target.value)}
              placeholder={t.field1Placeholder}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-rose-500 transition-colors"
              required
            />
          </div>

          {/* Video Topic / Description */}
          <div className="space-y-2 md:col-span-2">
            <label htmlFor="video-topic" className="block text-xs font-semibold text-slate-200 uppercase tracking-wider">
              {t.field2Label} <span className="text-rose-400">*</span>
            </label>
            <textarea id="video-topic" disabled={isLoading}
              value={videoTopic}
              onChange={(e) => setVideoTopic(e.target.value)}
              rows={3}
              placeholder={t.field2Placeholder}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-rose-500 transition-colors resize-none"
              required
            />
          </div>

          {/* Video Context (Optional) */}
          <div className="space-y-2 md:col-span-2">
            <label htmlFor="video-context" className="block text-xs font-semibold text-slate-200 uppercase tracking-wider">
              Video context (optional)
            </label>
            <textarea id="video-context" disabled={isLoading}
              value={videoContext}
              onChange={(e) => setVideoContext(e.target.value)}
              rows={2}
              placeholder="Briefly describe what happens in the video, its most important moment, or paste part of the transcript."
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-rose-500 transition-colors resize-none"
            />
            <p className="text-[11px] text-slate-400">
              Briefly describe what happens in the video, its most important moment, or paste part of the transcript.
            </p>
          </div>

          {/* Category */}
          <div className="space-y-2">
            <label htmlFor="video-category" className="block text-xs font-semibold text-slate-300">{t.categoryLabel}</label>
            <select id="video-category" disabled={isLoading}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-rose-500"
            >
              <option value={t.catTech}>{t.catTech}</option>
              <option value={t.catFinance}>{t.catFinance}</option>
              <option value={t.catGaming}>{t.catGaming}</option>
              <option value={t.catEducation}>{t.catEducation}</option>
              <option value={t.catVlog}>{t.catVlog}</option>
              <option value={t.catComedy}>{t.catComedy}</option>
              <option value={t.catScience}>{t.catScience}</option>
              <option value={t.catSports}>{t.catSports}</option>
            </select>
          </div>

          {/* Target Audience */}
          <div className="space-y-2">
            <label htmlFor="target-audience" className="block text-xs font-semibold text-slate-300">{t.audienceLabel}</label>
            <input id="target-audience" disabled={isLoading}
              type="text"
              value={targetAudience}
              onChange={(e) => setTargetAudience(e.target.value)}
              placeholder={t.audiencePlaceholder}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-rose-500"
            />
          </div>
        </div>

        <div className="space-y-3">
          <span className="block text-xs font-semibold text-slate-300">
            {thumbnailImage ? t.uploadLabel : <label htmlFor="thumbnail-file">{t.uploadLabel}</label>}
          </span>

          {thumbnailImage ? (
            <div className="relative rounded-xl overflow-hidden border border-slate-700 max-w-lg mx-auto bg-black aspect-video group">
              <img src={thumbnailImage} alt="Uploaded thumbnail" className="w-full h-full object-contain" />
              <button
                type="button"
                id="remove-image" disabled={isLoading} ref={removeButton} aria-label={t.removeUploadedThumbnail}
                onClick={() => { ++uploadVersion.current; setPreparedImage(undefined); requestAnimationFrame(() => uploadButton.current?.focus()); }}
                className="absolute top-3 right-3 p-1.5 rounded-full bg-slate-900/80 text-white hover:bg-rose-600 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3 text-center text-xs text-emerald-400 font-medium">
                {t.imageUploaded}
              </div>
            </div>
          ) : (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              className="border-2 border-dashed border-slate-700 hover:border-rose-500 rounded-xl text-center transition-colors bg-slate-950/50"
            >
              <input
                type="file" id="thumbnail-file" disabled={isLoading}
                ref={fileInputRef}
                onChange={handleImageUpload}
                accept="image/*"
                className="hidden"
              />
              <button type="button" ref={uploadButton} onClick={() => fileInputRef.current?.click()}
                className="w-full cursor-pointer space-y-3 rounded-xl p-8 focus-visible:outline-2 focus-visible:outline-sky-400">
                <span className="w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center mx-auto text-rose-400">
                  <Upload className="w-6 h-6" />
                </span>
                <span className="block">
                  <span className="block text-sm font-semibold text-white">{t.dragDrop}</span>
                  <span className="mt-1 block text-xs text-slate-400">{t.sizeRec}</span>
                </span>
              </button>
            </div>
          )}
          <span role="status" className="text-sm">{processing ? t.processingImage : isLoading ? (organizing ? 'Organizing your assessment…' : 'Analyzing your thumbnail…') : ''}</span>
          {uploadError && <p role="alert" className="text-sm text-rose-300">{uploadError}</p>}
          {preparedImage && (
            <details className="rounded-lg border border-slate-800 p-3 text-sm">
              <summary className="cursor-pointer font-semibold text-slate-200">{t.qaImageChecks}</summary>
              <p className="my-2 text-xs text-slate-400">{t.qaImageChecksIndependent}</p>
              {preparedImage.luma && <p className="mb-3 text-xs text-slate-300">{t.lumaSummary(preparedImage.luma)}</p>}
              <ul className="grid min-w-0 gap-3 sm:grid-cols-2">
                {preparedImage.findings.map(finding => (
                  <li key={finding.id} className="min-w-0 rounded-lg bg-slate-950 p-3">
                    <p className="font-semibold text-slate-200">
                      {finding.description} · {finding.severity === 'passed' ? t.qaStatuses.passed : t.qaStatuses.warning}
                    </p>
                    <ImageMeasurementDetails finding={finding} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        {tooLong && (
          <p role="alert" className="text-sm text-rose-300">
            <a href={`#${tooLong.id}`} className="underline">{tooLong.label}</a> exceeds the limit of {tooLong.limit} characters.
          </p>
        )}
        <button
          type="submit"
          disabled={isLoading || processing || Boolean(tooLong)}
          className={`w-full py-4 rounded-xl font-bold text-sm text-white flex items-center justify-center space-x-2 transition-all shadow-lg ${
            isLoading || processing || tooLong
              ? 'bg-slate-800 cursor-not-allowed text-slate-400'
              : 'bg-gradient-to-r from-rose-600 via-rose-500 to-amber-500 hover:from-rose-500 hover:to-amber-400 shadow-rose-950/40 cursor-pointer active:scale-[0.99]'
          }`}
        >
          {isLoading ? (
            <>
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              <span>{(organizing ? 'Organizing your assessment…' : 'Analyzing your thumbnail…')}</span>
            </>
          ) : (
            <>
              <Sparkles className="w-5 h-5 text-amber-300" />
              <span>{t.submitAnalyze}</span>
            </>
          )}
        </button>
        {isLoading && onCancel && <button type="button" className="block mx-auto rounded-lg border border-slate-600 px-4 py-2 text-sm" onClick={onCancel}>
          Cancel analysis
        </button>}
      </form>
    </div>
  );
};
