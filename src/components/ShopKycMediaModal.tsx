import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Crosshair,
  ExternalLink,
  FolderOpen,
  MapPin,
  RefreshCw,
  Search,
  Square,
  Video,
  X,
} from 'lucide-react';
import { useToast } from './ToastContext';
import { api } from '../lib/api';

export interface ResolvedMapsLocation {
  lat: number;
  lng: number;
  formattedAddress: string;
  city?: string;
  googlePlaceId?: string;
  googleMapsUrl: string;
  source: string;
  mapsApiConnected: boolean;
}

interface ShopKycMediaModalProps {
  open: boolean;
  initialMode?: 'PHOTO' | 'VIDEO';
  shopName: string;
  defaultLat: number;
  defaultLng: number;
  defaultAddress: string;
  onClose: () => void;
  onUploaded: () => Promise<void> | void;
}

export function ShopKycMediaModal({
  open,
  initialMode = 'PHOTO',
  shopName,
  defaultLat,
  defaultLng,
  defaultAddress,
  onClose,
  onUploaded,
}: ShopKycMediaModalProps) {
  const { pushToast } = useToast();

  const [mode, setMode] = useState<'PHOTO' | 'VIDEO'>(initialMode);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  // Live Location / Google Maps state
  const [locLat, setLocLat] = useState<number>(defaultLat);
  const [locLng, setLocLng] = useState<number>(defaultLng);
  const [locAddress, setLocAddress] = useState<string>(defaultAddress);
  const [googlePlaceId, setGooglePlaceId] = useState<string | undefined>(undefined);
  const [googleMapsUrl, setGoogleMapsUrl] = useState<string>(
    `https://www.google.com/maps/search/?api=1&query=${defaultLat},${defaultLng}`
  );
  const [mapsApiConnected, setMapsApiConnected] = useState<boolean>(false);
  const [resolvingLoc, setResolvingLoc] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [syncToProfile, setSyncToProfile] = useState<boolean>(true);

  // Media recording & preview state
  const [recording, setRecording] = useState<boolean>(false);
  const [recordSeconds, setRecordSeconds] = useState<number>(0);
  const [capturedMedia, setCapturedMedia] = useState<{
    kind: 'PHOTO' | 'VIDEO';
    mimeType: string;
    dataUrl: string;
    durationSec?: number;
    capturedAt: string;
  } | null>(null);
  const [uploading, setUploading] = useState<boolean>(false);

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopStream = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore stop errors
      }
    }
    recorderRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setRecording(false);
    setCameraReady(false);
  }, []);

  const resolveViaServer = useCallback(
    async (payload: { lat?: number; lng?: number; query?: string }) => {
      setResolvingLoc(true);
      try {
        const res = await api<ResolvedMapsLocation>('/service-connect/maps/resolve-location', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setLocLat(res.lat);
        setLocLng(res.lng);
        setLocAddress(res.formattedAddress);
        setGooglePlaceId(res.googlePlaceId);
        setGoogleMapsUrl(res.googleMapsUrl);
        setMapsApiConnected(Boolean(res.mapsApiConnected));
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Unable to resolve shop coordinates',
          'error'
        );
      } finally {
        setResolvingLoc(false);
      }
    },
    [pushToast]
  );

  const fetchLiveGpsAndResolve = useCallback(() => {
    if (!navigator.geolocation) {
      void resolveViaServer({ lat: defaultLat, lng: defaultLng });
      return;
    }
    setResolvingLoc(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void resolveViaServer({
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
        });
      },
      () => {
        void resolveViaServer({ lat: locLat || defaultLat, lng: locLng || defaultLng });
      },
      { enableHighAccuracy: true, timeout: 5000 }
    );
  }, [defaultLat, defaultLng, locLat, locLng, resolveViaServer]);

  const startCamera = useCallback(async () => {
    stopStream();
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera feed not supported here. Use Device Camera / Upload below.');
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: mode === 'VIDEO',
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      }
      streamRef.current = stream;
      if (videoElRef.current) {
        videoElRef.current.srcObject = stream;
        await videoElRef.current.play().catch(() => undefined);
      }
      setCameraReady(true);
    } catch {
      setCameraError('Camera access blocked or unavailable. Use Capture / Upload File below.');
    }
  }, [facingMode, mode, stopStream]);

  useEffect(() => {
    if (!open) {
      stopStream();
      setCapturedMedia(null);
      return;
    }
    setMode(initialMode);
    setLocLat(defaultLat);
    setLocLng(defaultLng);
    setLocAddress(defaultAddress);
    setGoogleMapsUrl(`https://www.google.com/maps/search/?api=1&query=${defaultLat},${defaultLng}`);
    fetchLiveGpsAndResolve();
  }, [open, initialMode, defaultLat, defaultLng, defaultAddress, fetchLiveGpsAndResolve, stopStream]);

  useEffect(() => {
    if (!open || capturedMedia) {
      stopStream();
      return;
    }
    void startCamera();
    return () => stopStream();
  }, [open, capturedMedia, mode, facingMode, startCamera, stopStream]);

  const capturePhoto = () => {
    const video = videoElRef.current;
    if (!video || video.videoWidth === 0) {
      pushToast('Camera frame not ready yet.', 'error');
      return;
    }
    const maxW = 1280;
    const scale = Math.min(1, maxW / video.videoWidth);
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);

    // Stamp live Google Maps GPS & workshop name footer onto the KYC photo
    const barH = Math.max(46, Math.round(height * 0.11));
    ctx.fillStyle = 'rgba(0, 22, 51, 0.84)';
    ctx.fillRect(0, height - barH, width, barH);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.max(13, Math.round(barH * 0.34))}px sans-serif`;
    ctx.fillText(
      `${shopName} · ${locLat.toFixed(5)}° N, ${locLng.toFixed(5)}° E`,
      14,
      height - Math.round(barH * 0.56)
    );
    ctx.fillStyle = '#d5e3ff';
    ctx.font = `${Math.max(11, Math.round(barH * 0.27))}px sans-serif`;
    ctx.fillText(
      `${locAddress.slice(0, 72)} · ${new Date().toLocaleString('en-IN')}`,
      14,
      height - Math.round(barH * 0.2)
    );

    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    setCapturedMedia({
      kind: 'PHOTO',
      mimeType: 'image/jpeg',
      dataUrl,
      capturedAt: new Date().toISOString(),
    });
  };

  const stopVideoRecording = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  }, []);

  const startVideoRecording = () => {
    const stream = streamRef.current;
    if (!stream || typeof MediaRecorder === 'undefined') {
      pushToast('Live video recording unsupported here — use Upload Video below.', 'error');
      return;
    }
    chunksRef.current = [];
    const preferredTypes = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    const supportedType = preferredTypes.find((t) => {
      try {
        return MediaRecorder.isTypeSupported(t);
      } catch {
        return false;
      }
    });
    const recorder = supportedType
      ? new MediaRecorder(stream, { mimeType: supportedType, videoBitsPerSecond: 900_000 })
      : new MediaRecorder(stream);

    const startedAtMs = Date.now();
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    recorder.onstop = () => {
      const mimeType = recorder.mimeType || 'video/webm';
      const blob = new Blob(chunksRef.current, { type: mimeType });
      const durationSec = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setCapturedMedia({
            kind: 'VIDEO',
            mimeType,
            dataUrl: reader.result,
            durationSec,
            capturedAt: new Date().toISOString(),
          });
        }
      };
      reader.readAsDataURL(blob);
      setRecording(false);
    };

    recorderRef.current = recorder;
    recorder.start(500);
    setRecording(true);
    setRecordSeconds(0);
    timerRef.current = window.setInterval(() => {
      setRecordSeconds((prev) => {
        const next = prev + 1;
        if (next >= 15) {
          stopVideoRecording();
        }
        return next;
      });
    }, 1000);
  };

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 9 * 1024 * 1024) {
      pushToast('Shop photo/video file must be under 9 MB.', 'error');
      return;
    }
    const isVid = file.type.startsWith('video/');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCapturedMedia({
          kind: isVid ? 'VIDEO' : 'PHOTO',
          mimeType: file.type || (isVid ? 'video/mp4' : 'image/jpeg'),
          dataUrl: reader.result,
          capturedAt: new Date().toISOString(),
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleUploadKycMedia = async () => {
    if (!capturedMedia) return;
    setUploading(true);
    try {
      await api('/service-connect/providers/me/documents', {
        method: 'POST',
        body: JSON.stringify({
          type: capturedMedia.kind === 'VIDEO' ? 'SHOP_VIDEO' : 'SHOP_PHOTO',
          title:
            capturedMedia.kind === 'VIDEO'
              ? `${shopName} — Live Geo-Tagged Shop Video`
              : `${shopName} — Live Geo-Tagged Shop Photo`,
          previewDataUrl: capturedMedia.dataUrl,
          mimeType: capturedMedia.mimeType,
          mediaKind: capturedMedia.kind,
          capturedLat: locLat,
          capturedLng: locLng,
          capturedAddress: locAddress,
          googlePlaceId,
          googleMapsUrl,
          capturedAt: capturedMedia.capturedAt,
          durationSec: capturedMedia.durationSec,
          syncLocationToPin: syncToProfile,
        }),
      });
      pushToast(
        `${
          capturedMedia.kind === 'VIDEO' ? 'Shop walkthrough video' : 'Shop photo'
        } uploaded & linked to Google Maps pin (${locLat.toFixed(4)}° N, ${locLng.toFixed(4)}° E)`,
        'success'
      );
      setCapturedMedia(null);
      await onUploaded();
      onClose();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to upload shop KYC media', 'error');
    } finally {
      setUploading(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#001633]/80 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-xl border border-[#e0e3e6] max-w-2xl w-full overflow-hidden shadow-2xl my-auto">
        <div className="px-4 py-3 bg-[#001633] text-white flex items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#afc7f3]">
              GWR Workshop KYC Onboarding · Photo &amp; Video Verification
            </div>
            <h3 className="font-display text-sm sm:text-base font-bold">{shopName}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white cursor-pointer"
            aria-label="Close Shop Media Modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-xs">
          {/* Step 1: Google Maps Live Location Lock */}
          <div className="p-3 rounded-lg bg-[#f7f9fc] border border-[#e0e3e6] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-[#001633]">
                <MapPin className="w-4 h-4 text-[#218653]" />
                <span>Live Location Linked to Google Maps</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#e6f4ec] text-[#17643d] font-bold">
                  {mapsApiConnected ? 'Google Maps API' : 'Live GPS Pin'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={fetchLiveGpsAndResolve}
                  disabled={resolvingLoc}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#001633] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                >
                  <Crosshair className="w-3 h-3" />
                  <span>{resolvingLoc ? 'Locating...' : 'Fetch Live GPS'}</span>
                </button>
                <a
                  href={googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#c4c6cf] bg-white text-[#001633] text-[11px] font-semibold"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Google Maps</span>
                </a>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search shop name or highway milestone (e.g. Shree Ganesh Garage Bhiwandi)"
                className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-[#c4c6cf] bg-white text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  if (searchQuery.trim()) {
                    void resolveViaServer({ query: searchQuery.trim() });
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#001633] bg-white text-[#001633] font-semibold cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Find Pin</span>
              </button>
            </div>

            <div className="text-[11px] text-[#44474e] space-y-0.5">
              <div className="font-mono font-semibold text-[#001633]">
                Locked Pin: {locLat.toFixed(5)}° N, {locLng.toFixed(5)}° E
              </div>
              <div>{locAddress}</div>
            </div>
            <label className="flex items-center gap-2 text-[11px] text-[#001633] cursor-pointer">
              <input
                type="checkbox"
                checked={syncToProfile}
                onChange={(e) => setSyncToProfile(e.target.checked)}
                className="rounded border-[#c4c6cf]"
              />
              <span>Associate &amp; lock this live GPS location onto our Workshop Profile pin</span>
            </label>
          </div>

          {/* Mode Tabs */}
          {!capturedMedia && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('PHOTO')}
                className={`py-2 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  mode === 'PHOTO'
                    ? 'bg-[#001633] border-[#001633] text-white'
                    : 'bg-white border-[#c4c6cf] text-[#44474e]'
                }`}
              >
                <Camera className="w-4 h-4" />
                <span>Take Shop Photo</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('VIDEO')}
                className={`py-2 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  mode === 'VIDEO'
                    ? 'bg-[#001633] border-[#001633] text-white'
                    : 'bg-white border-[#c4c6cf] text-[#44474e]'
                }`}
              >
                <Video className="w-4 h-4" />
                <span>Record Shop Video (15s)</span>
              </button>
            </div>
          )}

          {/* Live Camera or Captured Preview */}
          <div className="relative rounded-xl overflow-hidden bg-[#001633] aspect-video flex items-center justify-center border border-[#e0e3e6]">
            {capturedMedia ? (
              capturedMedia.kind === 'VIDEO' ? (
                <video
                  src={capturedMedia.dataUrl}
                  controls
                  playsInline
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <img
                  src={capturedMedia.dataUrl}
                  alt="Captured Workshop KYC Preview"
                  className="w-full h-full object-contain bg-black"
                />
              )
            ) : cameraError ? (
              <div className="p-5 text-center text-white space-y-2 max-w-sm">
                <div className="font-semibold text-xs">{cameraError}</div>
                <div className="text-[11px] text-[#afc7f3]">
                  Your captured photo or video from device storage will still attach live coordinates ({locLat.toFixed(4)}, {locLng.toFixed(4)}).
                </div>
              </div>
            ) : (
              <>
                <video
                  ref={videoElRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-full object-cover"
                />
                {recording && (
                  <div className="absolute top-3 right-3 px-2.5 py-1 rounded bg-[#ba1a1a] text-white font-mono text-[11px] font-bold">
                    REC 00:{String(recordSeconds).padStart(2, '0')} / 00:15
                  </div>
                )}
                <div className="absolute bottom-2 left-2 right-2 px-2.5 py-1.5 rounded bg-[#001633]/80 text-white text-[10px] font-mono truncate">
                  GPS {locLat.toFixed(4)}° N, {locLng.toFixed(4)}° E · {locAddress}
                </div>
              </>
            )}
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {capturedMedia ? (
              <>
                <button
                  type="button"
                  onClick={() => setCapturedMedia(null)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#c4c6cf] bg-white text-[#001633] font-semibold cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retake {capturedMedia.kind === 'VIDEO' ? 'Video' : 'Photo'}</span>
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => void handleUploadKycMedia()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#218653] hover:bg-[#17643d] text-white font-semibold cursor-pointer disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {uploading
                      ? 'Uploading & Locking Location...'
                      : `Submit Geo-Tagged Shop ${capturedMedia.kind === 'VIDEO' ? 'Video' : 'Photo'} for KYC`}
                  </span>
                </button>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {cameraReady && mode === 'PHOTO' && (
                    <button
                      type="button"
                      onClick={capturePhoto}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#001633] text-white font-semibold cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Capture Geo-Tagged Photo</span>
                    </button>
                  )}
                  {cameraReady && mode === 'VIDEO' && !recording && (
                    <button
                      type="button"
                      onClick={startVideoRecording}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#ba1a1a] text-white font-semibold cursor-pointer"
                    >
                      <Video className="w-4 h-4" />
                      <span>Start Recording Shop Video</span>
                    </button>
                  )}
                  {recording && (
                    <button
                      type="button"
                      onClick={stopVideoRecording}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#001633] text-white font-semibold cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-white" />
                      <span>Stop &amp; Preview ({recordSeconds}s)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                    }
                    className="px-3 py-2 rounded-lg border border-[#c4c6cf] bg-white text-[#001633] font-semibold cursor-pointer"
                  >
                    Flip Camera
                  </button>
                </div>

                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#c4c6cf] bg-[#f7f9fc] text-[#001633] font-semibold cursor-pointer">
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>{mode === 'VIDEO' ? 'Device Video' : 'Device Photo'}</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={mode === 'VIDEO' ? 'video/*' : 'image/*'}
                    capture="environment"
                    onChange={handleFilePicked}
                    className="sr-only"
                  />
                </label>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
