import React, { useState, useRef } from 'react';
import { Upload, Image as ImageIcon, Sparkles, X, Wand2, Flame, Lock } from 'lucide-react';
import { VideoInput } from '../types';
import { useLanguage } from '../context/LanguageContext';

interface ThumbnailFormProps {
  onSubmit: (data: VideoInput) => void;
  isLoading: boolean;
}

const MAX_SOURCE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_UPLOAD_IMAGE_BYTES = 2.25 * 1024 * 1024;
const MAX_IMAGE_WIDTH = 1600;
const MAX_IMAGE_HEIGHT = 900;

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The image could not be read.'));
    reader.readAsDataURL(blob);
  });

async function prepareImageForUpload(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('The image could not be decoded.'));
      element.src = objectUrl;
    });

    const scale = Math.min(1, MAX_IMAGE_WIDTH / image.naturalWidth, MAX_IMAGE_HEIGHT / image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));

    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing is unavailable in this browser.');

    context.fillStyle = '#000000';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    for (const quality of [0.88, 0.8, 0.7, 0.6]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= MAX_UPLOAD_IMAGE_BYTES) return blobToDataUrl(blob);
    }

    throw new Error('The image is still too large after optimization.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const ThumbnailForm: React.FC<ThumbnailFormProps> = ({ onSubmit, isLoading }) => {
  const { t, language } = useLanguage();

  const DEMO_PRESETS = [
    {
      title: t.presetDemo1Title,
      topic: t.presetDemo1Topic,
      category: t.catFinance,
      audience: 'Entrepreneurs & Developers',
      hasImage: false,
      emotion: t.emotionShock,
    },
    {
      title: t.presetDemo2Title,
      topic: t.presetDemo2Topic,
      category: t.catGaming,
      audience: 'Youth & Gamers',
      hasImage: false,
      emotion: t.emotionEnergy,
    },
    {
      title: t.presetDemo3Title,
      topic: t.presetDemo3Topic,
      category: t.catEducation,
      audience: 'Students & Career Changers',
      hasImage: false,
      emotion: t.emotionTrust,
    },
  ];

  const [videoTitle, setVideoTitle] = useState('');
  const [videoTopic, setVideoTopic] = useState('');
  const [videoContext, setVideoContext] = useState('');
  const [category, setCategory] = useState(t.catTech);
  const [targetAudience, setTargetAudience] = useState('General YouTube Audience');
  const [hasOwnThumbnail, setHasOwnThumbnail] = useState<boolean>(true);
  const [thumbnailImage, setThumbnailImage] = useState<string | null>(null);
  const [emotionGoal, setEmotionGoal] = useState(t.emotionShock);
  const [customStyle, setCustomStyle] = useState('Dramatic Lighting, High Contrast, Minimalist Text');
  const [showBetaNotice, setShowBetaNotice] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const processImageFile = async (file: File) => {
    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (!validTypes.includes(file.type)) {
      alert('Invalid file format. Please upload a JPEG, PNG, or WEBP image.');
      return;
    }
    if (file.size > MAX_SOURCE_IMAGE_BYTES) {
      alert(t.alertMax10mb);
      return;
    }
    try {
      setThumbnailImage(await prepareImageForUpload(file));
    } catch (error) {
      alert(error instanceof Error ? error.message : 'The image could not be processed.');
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
    setHasOwnThumbnail(preset.hasImage);
    setEmotionGoal(preset.emotion);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!videoTitle.trim() || !videoTopic.trim()) {
      alert(t.alertFillFields);
      return;
    }

    if (hasOwnThumbnail && !thumbnailImage) {
      alert(t.alertUploadImage);
      return;
    }

    onSubmit({
      videoTitle,
      videoTopic,
      videoContext: videoContext.trim() || undefined,
      category,
      targetAudience,
      hasOwnThumbnail,
      thumbnailImage,
      emotionGoal,
      customStyle,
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
            <label className="block text-xs font-semibold text-slate-200 uppercase tracking-wider">
              {t.field1Label} <span className="text-rose-400">*</span>
            </label>
            <input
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
            <label className="block text-xs font-semibold text-slate-200 uppercase tracking-wider">
              {t.field2Label} <span className="text-rose-400">*</span>
            </label>
            <textarea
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
            <label className="block text-xs font-semibold text-slate-200 uppercase tracking-wider">
              Video context (optional)
            </label>
            <textarea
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
            <label className="block text-xs font-semibold text-slate-300">{t.categoryLabel}</label>
            <select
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
            <label className="block text-xs font-semibold text-slate-300">{t.audienceLabel}</label>
            <input
              type="text"
              value={targetAudience}
              onChange={(e) => setTargetAudience(e.target.value)}
              placeholder={t.audiencePlaceholder}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-rose-500"
            />
          </div>
        </div>

        {/* Thumbnail Choice Mode */}
        <div className="space-y-4 pt-4 border-t border-slate-800">
          <label className="block text-xs font-semibold text-slate-200 uppercase tracking-wider">
            {t.modeLabel}
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Active Mode: Analyze Existing Thumbnail */}
            <button
              type="button"
              onClick={() => setHasOwnThumbnail(true)}
              className={`flex items-start space-x-3 p-4 rounded-xl border transition-all text-left cursor-pointer ${
                hasOwnThumbnail
                  ? 'bg-rose-950/40 border-rose-500 text-white shadow-lg shadow-rose-950/30'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
              }`}
            >
              <div
                className={`p-2 rounded-lg shrink-0 ${
                  hasOwnThumbnail ? 'bg-rose-500 text-white' : 'bg-slate-800 text-slate-400'
                }`}
              >
                <ImageIcon className="w-5 h-5" />
              </div>
              <div>
                <span className="font-semibold text-sm block text-white">{t.modeHasImageTitle}</span>
                <span className="text-xs text-slate-400 block mt-0.5">{t.modeHasImageSub}</span>
              </div>
            </button>

            {/* Restricted Beta Mode: No Thumbnail Yet (Design with AI) */}
            <button
              type="button"
              onClick={() => setShowBetaNotice(true)}
              className="flex items-start space-x-3 p-4 rounded-xl border border-slate-800 bg-slate-950/70 hover:border-amber-500/50 hover:bg-slate-900/60 transition-all text-left cursor-pointer relative group"
            >
              <div className="p-2 rounded-lg bg-slate-800/90 text-amber-400 border border-amber-500/20 shrink-0 group-hover:border-amber-500/40">
                <Wand2 className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0 pr-1">
                <div className="flex items-center space-x-2">
                  <span className="font-semibold text-sm text-slate-200 group-hover:text-white">
                    {t.modeNoImageTitle}
                  </span>
                  <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-500/20 text-amber-300 border border-amber-500/40 uppercase tracking-wider">
                    <Lock className="w-2.5 h-2.5 mr-0.5" />
                    BETA
                  </span>
                </div>
                <span className="text-xs text-slate-400 block mt-0.5">{t.modeNoImageSub}</span>
              </div>
            </button>
          </div>
        </div>

        {/* Beta Notice Modal / Popup */}
        {showBetaNotice && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in">
            <div className="bg-slate-900 border border-amber-500/40 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 relative overflow-hidden">
              <div className="absolute top-0 right-0 w-36 h-36 bg-amber-500/10 rounded-full blur-2xl pointer-events-none" />

              <div className="flex items-start space-x-3.5">
                <div className="p-2.5 rounded-xl bg-amber-500/20 border border-amber-500/30 text-amber-400 shrink-0 mt-0.5">
                  <Lock className="w-6 h-6" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center space-x-2">
                    <h3 className="text-base font-bold text-white">
                      Feature in Closed Beta
                    </h3>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                      BETA
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 mt-2 leading-relaxed">
                    AI-powered thumbnail generation from scratch is currently in <strong>Closed Beta</strong> and accessible to invited testers only.
                  </p>
                  <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                    You can upload your existing YouTube thumbnail to run full CTR diagnostic audits and get actionable <strong>ADD, REMOVE & ADJUST revision directives</strong> right now.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end space-x-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowBetaNotice(false)}
                  className="px-5 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs rounded-xl transition-colors cursor-pointer shadow-lg shadow-amber-500/20"
                >
                  Got it
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mode A: Image Upload Area */}
        {hasOwnThumbnail ? (
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-slate-300">{t.uploadLabel}</label>

            {thumbnailImage ? (
              <div className="relative rounded-xl overflow-hidden border border-slate-700 max-w-lg mx-auto bg-black aspect-video group">
                <img src={thumbnailImage} alt="Uploaded thumbnail" className="w-full h-full object-cover" />
                <button
                  type="button"
                  onClick={() => setThumbnailImage(null)}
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
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-700 hover:border-rose-500 rounded-xl p-8 text-center cursor-pointer transition-colors bg-slate-950/50 space-y-3"
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleImageUpload}
                  accept="image/*"
                  className="hidden"
                />
                <div className="w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center mx-auto text-rose-400">
                  <Upload className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">{t.dragDrop}</p>
                  <p className="text-xs text-slate-400 mt-1">{t.sizeRec}</p>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Mode B: Creative Direction Inputs */
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-950/60 p-4 rounded-xl border border-slate-800">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-300">{t.emotionLabel}</label>
              <select
                value={emotionGoal}
                onChange={(e) => setEmotionGoal(e.target.value)}
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200"
              >
                <option value={t.emotionShock}>{t.emotionShock}</option>
                <option value={t.emotionEnergy}>{t.emotionEnergy}</option>
                <option value={t.emotionTrust}>{t.emotionTrust}</option>
                <option value={t.emotionUrgency}>{t.emotionUrgency}</option>
                <option value={t.emotionDrama}>{t.emotionDrama}</option>
              </select>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-300">{t.styleLabel}</label>
              <input
                type="text"
                value={customStyle}
                onChange={(e) => setCustomStyle(e.target.value)}
                placeholder={t.stylePlaceholder}
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
              />
            </div>
          </div>
        )}

        {/* Submit Button */}
        {/* Features Included Tag */}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1 pb-1 text-[11px] text-slate-400">
          <span className="flex items-center gap-1 text-slate-300">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            Title–Cover Semantic Harmony
          </span>
          <span className="text-slate-600">•</span>
          <span className="flex items-center gap-1 text-purple-300">
            <span className="w-1.5 h-1.5 rounded-full bg-purple-400" />
            Evolutionary Psychology & Perception Audit
          </span>
          <span className="text-slate-600">•</span>
          <span className="flex items-center gap-1 text-amber-300">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            A/B Split Test Engine
          </span>
        </div>

        <button
          type="submit"
          disabled={isLoading}
          className={`w-full py-4 rounded-xl font-bold text-sm text-white flex items-center justify-center space-x-2 transition-all shadow-lg ${
            isLoading
              ? 'bg-slate-800 cursor-not-allowed text-slate-400'
              : 'bg-gradient-to-r from-rose-600 via-rose-500 to-amber-500 hover:from-rose-500 hover:to-amber-400 shadow-rose-950/40 cursor-pointer active:scale-[0.99]'
          }`}
        >
          {isLoading ? (
            <>
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              <span>{t.loadingText}</span>
            </>
          ) : (
            <>
              <Sparkles className="w-5 h-5 text-amber-300" />
              <span>{hasOwnThumbnail ? t.submitAnalyze : t.submitGenerate}</span>
            </>
          )}
        </button>
      </form>
    </div>
  );
};
