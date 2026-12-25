import { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, Layers, ShieldAlert, Smartphone } from 'lucide-react';
import { getAndroidProjectFiles } from '../lib/androidProject';
import { buildZipBlob, triggerZipDownload } from '../lib/zipBuilder';

export function AndroidApkView() {
  const files = useMemo(() => getAndroidProjectFiles(), []);
  const [selectedPath, setSelectedPath] = useState(files[6]?.path ?? files[0].path);
  const [downloading, setDownloading] = useState(false);
  const [downloadedOnce, setDownloadedOnce] = useState(false);
  const [copied, setCopied] = useState(false);

  const selectedFile = files.find((f) => f.path === selectedPath) ?? files[0];

  const handleDownloadZip = () => {
    setDownloading(true);
    try {
      const blob = buildZipBlob(files);
      triggerZipDownload(blob, 'CandleSenseAI-Android-APK-Project.zip');
      setDownloadedOnce(true);
    } finally {
      window.setTimeout(() => setDownloading(false), 400);
    }
  };

  const handleCopyFile = async () => {
    try {
      await navigator.clipboard.writeText(selectedFile.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="space-y-4">
      {/* Honest APK Status + Primary Download Card */}
      <section className="rounded-2xl border border-slate-800 bg-[#0c1322] p-4 sm:p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              Native Android App (MediaProjection + Floating Overlay)
            </div>
            <h1 className="text-lg font-bold text-white sm:text-xl">
              Pocket Option ની ઉપર સાચું Screen Capture APK
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
              Android Chrome વેબસાઈટને બીજી એપની સ્ક્રીન રેકોર્ડ કરવા નથી દેતું, પણ આ નેટિવ{' '}
              <strong>Kotlin Android App</strong> માં <strong>MediaProjection</strong> (લાઈવ સ્ક્રીન કેપ્ચર) અને{' '}
              <strong>SYSTEM_ALERT_WINDOW</strong> (સીધા Pocket Option ની ઉપર ક્લિકેબલ બટનો વાળું પોપઅપ) છે.
            </p>
          </div>

          <button
            type="button"
            onClick={handleDownloadZip}
            disabled={downloading}
            className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-bold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {downloading ? 'Preparing ZIP…' : downloadedOnce ? 'Download ZIP Again' : 'Download Android Project (.zip)'}
          </button>
        </div>

        {/* Honest technical disclosure */}
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <div>
            <strong>સીધી સાચી વાત:</strong> આ વેબ સર્વરમાં Java / Android SDK ન હોવાથી અહીંથી તૈયાર{' '}
            <code className="font-mono-tabular">.apk</code> ફાઈલ સીધી કમ્પાઈલ નથી થઈ શકતી (અને અમે ખોટી/નકલી APK ફાઈલ નથી આપતા). પણ આ ZIP માં{' '}
            <strong>100% તૈયાર GitHub Actions APK Builder</strong> ઉમેરેલ છે — જેથી લેપટોપ વગર, ફક્ત ફોનથી જ 2 મિનિટમાં સાચી ઇન્સ્ટોલ થઈ શકે એવી{' '}
            <code className="font-mono-tabular">app-debug.apk</code> બની જશે.
          </div>
        </div>
      </section>

      {/* 3-Step Phone-Only Build Guide */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
          <div className="font-mono-tabular text-xs font-bold text-emerald-300">STEP 1</div>
          <h2 className="mt-1 text-sm font-bold text-white">ZIP ડાઉનલોડ કરીને GitHub પર મૂકો</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
            ઉપરથી ZIP ડાઉનલોડ કરો, Extract કરો અને બધી ફાઈલો (ખાસ કરીને{' '}
            <code className="font-mono-tabular text-slate-100">.github/workflows/build-apk.yml</code>) એક નવા GitHub Repository માં અપલોડ કરો.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
          <div className="font-mono-tabular text-xs font-bold text-sky-300">STEP 2</div>
          <h2 className="mt-1 text-sm font-bold text-white">GitHub Actions થી APK બનાવો</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
            GitHub માં <strong>Actions</strong> ટૅબ ખોલો → <strong>Build CandleSense AI APK</strong> →{' '}
            <strong>Run workflow</strong> દબાવો. આશરે 2 મિનિટમાં <strong>app-debug.apk</strong> તૈયાર થઈ જશે.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
          <div className="font-mono-tabular text-xs font-bold text-amber-300">STEP 3</div>
          <h2 className="mt-1 text-sm font-bold text-white">ફોનમાં ઇન્સ્ટોલ કરો અને લાઈવ વાપરો</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
            Artifacts માંથી <strong>CandleSenseAI-debug-apk</strong> ડાઉનલોડ કરી ઇન્સ્ટોલ કરો → Overlay અને Screen Capture પરમિશન આપો → Pocket Option ખોલો.
          </p>
        </div>
      </section>

      {/* What's Inside the Native Android App */}
      <section className="rounded-2xl border border-slate-800 bg-[#0c1322] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Layers className="h-4 w-4 text-sky-300" aria-hidden="true" />
            Android Project Files ({files.length})
          </div>
          <button
            type="button"
            onClick={handleCopyFile}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy File'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[280px_1fr]">
          <div className="max-h-[360px] space-y-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-2">
            {files.map((file) => {
              const shortName = file.path.split('/').pop() ?? file.path;
              const isSelected = file.path === selectedFile.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    isSelected
                      ? 'bg-emerald-600/20 text-emerald-200'
                      : 'text-slate-300 hover:bg-slate-800/80'
                  }`}
                >
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
                  <span className="truncate font-medium">{shortName}</span>
                </button>
              );
            })}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#050811]">
            <div className="font-mono-tabular border-b border-slate-800 px-3 py-2 text-[11px] text-slate-400">
              {selectedFile.path}
            </div>
            <pre className="font-mono-tabular max-h-[320px] overflow-auto p-3 text-[11px] leading-relaxed text-slate-200">
              {selectedFile.content}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}
