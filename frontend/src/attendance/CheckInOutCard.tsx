// src/attendance/CheckInOutCard.tsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import * as faceapi from "face-api.js";
import attendanceApi from "../api/attendanceApi";
import { reverseGeocode } from "./reverseGeocoding";

type Props = {
  todayStatus: {
    checkInAt: string | null;
    checkOutAt: string | null;
    canCheckIn: boolean;
    canCheckOut: boolean;
  } | null;
  reloadToday: () => Promise<void>;
};

const CheckInOutCard: React.FC<Props> = ({ todayStatus, reloadToday }) => {
  // Camera
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isCameraOn, setIsCameraOn] = useState(false);
  const [busy, setBusy] = useState(false);

  // GPS
  const [gpsLat, setGpsLat] = useState<number | null>(null);
  const [gpsLng, setGpsLng] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsAddress, setGpsAddress] = useState<string | null>(null);
  const [isResolvingAddress, setIsResolvingAddress] = useState(false);

  // UI message
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const getModelsBaseUrl = () => "/models";

  const detectorOptions = useMemo(
    () =>
      new faceapi.TinyFaceDetectorOptions({
        inputSize: 416,
        scoreThreshold: 0.6,
      }),
    []
  );

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const euclideanDistance = (a: number[], b: number[]) => {
    if (a.length !== b.length) return Number.POSITIVE_INFINITY;
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      const d = a[i] - b[i];
      sum += d * d;
    }
    return Math.sqrt(sum);
  };

  // ====== Load face-api models ======
  useEffect(() => {
    const loadModels = async () => {
      try {
        const url = getModelsBaseUrl();
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(url),
          faceapi.nets.faceLandmark68Net.loadFromUri(url),
          faceapi.nets.faceRecognitionNet.loadFromUri(url),
        ]);
        setModelsLoaded(true);
      } catch (err) {
        console.error("Load face models error", err);
        setLoadError("Không tải được model nhận diện khuôn mặt.");
      }
    };

    loadModels();
  }, []);

  // ====== Camera helpers ======
  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraOn(false);
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const startCamera = async () => {
    setError(null);
    setMessage(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Trình duyệt không hỗ trợ camera.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setIsCameraOn(true);
    } catch (err) {
      console.error(err);
      setError("Không bật được camera. Vui lòng kiểm tra quyền truy cập.");
    }
  };

  // ====== GPS + Reverse Geocoding ======
  const getLocation = () => {
    setGpsError(null);
    setMessage(null);
    setGpsAddress(null);
    setIsResolvingAddress(false);

    if (!navigator.geolocation) {
      setGpsError("Trình duyệt không hỗ trợ GPS.");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;

        setGpsLat(lat);
        setGpsLng(lng);

        try {
          setIsResolvingAddress(true);
          const addr = await reverseGeocode(lat, lng);
          setGpsAddress(addr);
        } catch (err) {
          console.error("Reverse geocoding error", err);
          setGpsError("Không lấy được địa chỉ từ GPS.");
        } finally {
          setIsResolvingAddress(false);
        }
      },
      (err) => {
        console.error(err);
        setGpsError("Không lấy được vị trí. Vui lòng cấp quyền GPS.");
      },
      { enableHighAccuracy: true }
    );
  };

  // ====== Face capture (quality gate + 2-frame stability) ======
  const captureOneDescriptor = async (): Promise<number[] | null> => {
    if (!videoRef.current) return null;

    const all = await faceapi
      .detectAllFaces(videoRef.current, detectorOptions)
      .withFaceLandmarks()
      .withFaceDescriptors();

    if (!all || all.length === 0) {
      setError("Không thấy khuôn mặt. Hãy nhìn thẳng và đủ sáng.");
      return null;
    }
    if (all.length > 1) {
      setError("Phát hiện nhiều khuôn mặt. Chỉ cho phép 1 người trong khung hình.");
      return null;
    }

    const one = all[0];
    const score = (one as any)?.detection?.score ?? 0;
    const box = (one as any)?.detection?.box;

    const minBox = 140;
    if (box?.width && box.width < minBox) {
      setError("Khuôn mặt quá xa. Hãy lại gần camera một chút.");
      return null;
    }
    if (score < 0.6) {
      setError("Ảnh hơi mờ/thiếu sáng. Hãy tăng sáng và giữ yên 1 giây.");
      return null;
    }

    return Array.from(one.descriptor);
  };

  const captureStableDescriptor = async (): Promise<number[] | null> => {
    const d1 = await captureOneDescriptor();
    if (!d1) return null;

    await sleep(250);

    const d2 = await captureOneDescriptor();
    if (!d2) return null;

    const dist = euclideanDistance(d1, d2);
    if (dist > 0.6) {
      setError("Hình ảnh chưa ổn định (mờ/di chuyển). Hãy giữ yên và thử lại.");
      return null;
    }

    return d2;
  };

  const ensureReady = () => {
    if (!modelsLoaded) {
      setError("Model nhận diện chưa sẵn sàng, vui lòng đợi.");
      return false;
    }
    if (!isCameraOn || !videoRef.current) {
      setError("Camera chưa bật.");
      return false;
    }
    if (gpsLat == null || gpsLng == null) {
      setError("Chưa có vị trí GPS. Hãy bấm 'Lấy lại vị trí'.");
      return false;
    }
    if (!gpsAddress) {
      setError("Đang lấy địa chỉ từ GPS. Vui lòng đợi vài giây rồi thử lại.");
      return false;
    }
    return true;
  };

  // ====== Check-in Face + GPS ======
  const handleCheckInFaceGps = async () => {
    if (todayStatus && !todayStatus.canCheckIn) return;

    setError(null);
    setMessage(null);

    if (!ensureReady()) return;

    try {
      setBusy(true);

      const embedding = await captureStableDescriptor();
      if (!embedding) return;

      const res = await attendanceApi.checkInWithFace({
        embedding,
        latitude: gpsLat ?? undefined,
        longitude: gpsLng ?? undefined,
        locationName: gpsAddress ?? undefined,
      });

      setMessage(res.message ?? "Check-in thành công.");
      await reloadToday();
      stopCamera();
    } catch (err: any) {
      console.error(err);
      const msg =
        err?.response?.data?.message ??
        "Check-in bằng Face + GPS thất bại. Vui lòng thử lại.";
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  // ====== Check-out Face + GPS ======
  const handleCheckOutFaceGps = async () => {
    if (!todayStatus?.canCheckOut) return;

    setError(null);
    setMessage(null);

    if (!ensureReady()) return;

    try {
      setBusy(true);

      const embedding = await captureStableDescriptor();
      if (!embedding) return;

      const res = await attendanceApi.checkOutWithFace({
        embedding,
        latitude: gpsLat ?? undefined,
        longitude: gpsLng ?? undefined,
        locationName: gpsAddress ?? undefined,
      });

      setMessage(res.message ?? "Check-out thành công.");
      await reloadToday();
      stopCamera();
    } catch (err: any) {
      console.error(err);
      const msg =
        err?.response?.data?.message ??
        "Check-out bằng Face + GPS thất bại. Vui lòng thử lại.";
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const canCheckInNow =
    modelsLoaded &&
    isCameraOn &&
    !busy &&
    (todayStatus ? todayStatus.canCheckIn : true);

  const canCheckOutNow =
    modelsLoaded && isCameraOn && !busy && !!todayStatus?.canCheckOut;

  // ====== RENDER ======
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-lg">Face Check-in / Check-out</h2>
        <span className="text-xs px-2 py-1 rounded-full bg-slate-50 text-slate-600 border border-slate-200">
          {modelsLoaded ? "Model sẵn sàng" : loadError ? "Lỗi model" : "Đang tải model..."}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Camera */}
        <div className="md:col-span-2">
          <div className="border-2 border-dashed border-gray-200 rounded-2xl h-64 flex items-center justify-center bg-gray-50 overflow-hidden relative">
            <video ref={videoRef} className="w-full h-full object-cover" autoPlay muted />
            {!isCameraOn && (
              <div className="absolute text-sm text-gray-400">Camera chưa bật</div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 mt-4">
            {!isCameraOn ? (
              <button
                onClick={startCamera}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
              >
                Bật camera
              </button>
            ) : (
              <button
                onClick={stopCamera}
                className="px-4 py-2 rounded-xl bg-gray-200 text-gray-700 text-sm font-medium hover:bg-gray-300"
              >
                Tắt camera
              </button>
            )}

            <button
              onClick={getLocation}
              className="px-4 py-2 rounded-xl bg-sky-50 text-sky-700 text-sm font-medium border border-sky-100 hover:bg-sky-100"
            >
              Lấy lại vị trí
            </button>

            <span className="text-xs text-gray-500">
              {gpsAddress
                ? "GPS OK"
                : gpsLat != null && gpsLng != null
                ? "Đang lấy địa chỉ..."
                : "Chưa có GPS"}
            </span>
          </div>
        </div>

        {/* GPS + nút check-in/out */}
        <div className="space-y-4 text-sm">
          <div>
            <h3 className="font-semibold mb-1">Vị trí · GPS</h3>

            <div className="px-3 py-2 rounded-xl bg-gray-50 border border-gray-200 text-xs space-y-1">
              <div className="font-medium">
                {gpsAddress
                  ? gpsAddress
                  : gpsLat != null && gpsLng != null
                  ? "Đang lấy địa chỉ từ GPS..."
                  : "Chưa có vị trí. Bấm 'Lấy lại vị trí'."}
              </div>

              {gpsLat != null && gpsLng != null && (
                <div className="text-[11px] text-gray-500">
                  (Lat: {gpsLat.toFixed(6)} · Lng: {gpsLng.toFixed(6)})
                </div>
              )}
            </div>

            {isResolvingAddress && (
              <p className="mt-1 text-[11px] text-gray-500">
                Đang chuyển đổi tọa độ sang địa chỉ...
              </p>
            )}
            {gpsError && <p className="mt-1 text-xs text-red-600">{gpsError}</p>}
          </div>

          <div className="space-y-3">
            <button
              onClick={handleCheckInFaceGps}
              disabled={!canCheckInNow}
              className="w-full px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60"
            >
              {busy ? "Đang xử lý..." : "Check-in (Face + GPS)"}
            </button>

            <button
              onClick={handleCheckOutFaceGps}
              disabled={!canCheckOutNow}
              className="w-full px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 disabled:opacity-60"
            >
              {busy ? "Đang xử lý..." : "Check-out (Face + GPS)"}
            </button>
          </div>

          {error && (
            <p className="text-xs text-red-600 bg-rose-50 border border-rose-100 rounded-xl px-3 py-2">
              {error}
            </p>
          )}
          {message && (
            <p className="text-xs text-green-700 bg-emerald-50 border border-emerald-100 rounded-xl px-3 py-2">
              {message}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default CheckInOutCard;
