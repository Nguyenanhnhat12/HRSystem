import React, { useEffect, useMemo, useRef, useState } from "react";
import * as faceapi from "face-api.js";
import type { EmployeeProfileResponse } from "../../api/profileApi";
import profileApi from "../../api/profileApi";
import api from "../../api/apiClient";

const ProfilePage: React.FC = () => {
  const [profile, setProfile] = useState<EmployeeProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Phone update
  const [phone, setPhone] = useState("");
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [updateErr, setUpdateErr] = useState<string | null>(null);

  // Face state
  const [hasFaceEmbedding, setHasFaceEmbedding] = useState(false);

  // Camera / face scan state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const [samples, setSamples] = useState<number[][]>([]);
  const targetSamples = 3;

  // Helper: convert avatar url sang absolute url
  const toAbsoluteUrl = (url?: string | null) => {
    if (!url) return "";
    if (url.startsWith("http")) return url;
    const base = api.defaults.baseURL ?? "";
    const root = base.replace(/\/api\/?$/i, "");
    return `${root}${url}`;
  };

  // FE load model từ thư mục public/models
  const getModelsBaseUrl = () => "/models";

  // Load profile
  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        const data = await profileApi.getMyProfile();
        setProfile(data);
        setHasFaceEmbedding(!!data.hasFaceEmbedding);
        setPhone(data.phone ?? "");
      } catch (err) {
        console.error(err);
        setProfile(null);
      } finally {
        setLoading(false);
      }
    };

    load();
  }, []);

  const handleUpdatePhone = async () => {
    if (!profile) return;

    try {
      setUpdateMsg(null);
      setUpdateErr(null);

      const trimmed = (phone ?? "").trim();
      setIsUpdating(true);

      await profileApi.updateMyProfile({
        fullName: profile.fullName, // BE đang cần fullName
        phone: trimmed,
      });

      setProfile((prev) => (prev ? { ...prev, phone: trimmed } : prev));
      setUpdateMsg("Cập nhật số điện thoại thành công.");
    } catch (e) {
      console.error(e);
      setUpdateErr("Cập nhật số điện thoại thất bại. Vui lòng thử lại.");
    } finally {
      setIsUpdating(false);
      setTimeout(() => {
        setUpdateMsg(null);
        setUpdateErr(null);
      }, 3000);
    }
  };

  // Load model nhận diện
  useEffect(() => {
    if (hasFaceEmbedding) return;

    const loadModels = async () => {
      try {
        const base = getModelsBaseUrl();
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(base),
          faceapi.nets.faceLandmark68Net.loadFromUri(base),
          faceapi.nets.faceRecognitionNet.loadFromUri(base),
        ]);
        setModelsLoaded(true);
      } catch (err) {
        console.error("Load face models error:", err);
        setScanError("Không tải được model nhận diện khuôn mặt.");
      }
    };

    loadModels();
  }, [hasFaceEmbedding]);

  // Stop camera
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

  // Tắt camera khi rời trang
  useEffect(() => {
    return () => stopCamera();
  }, []);

  // Start camera
  const startCamera = async () => {
    try {
      setScanError(null);
      setScanMessage(null);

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
      setScanError("Không bật được camera. Vui lòng kiểm tra quyền truy cập.");
    }
  };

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

  /**
   * Quality gate:
   * - đúng 1 khuôn mặt
   * - score đủ
   * - box mặt đủ lớn (giảm fail do mờ/xa)
   */
  const captureOneDescriptor = async (): Promise<number[] | null> => {
    if (!videoRef.current) return null;

    // detectAll để check số lượng khuôn mặt
    const all = await faceapi
      .detectAllFaces(videoRef.current, detectorOptions)
      .withFaceLandmarks()
      .withFaceDescriptors();

    if (!all || all.length === 0) {
      setScanError("Không thấy khuôn mặt. Hãy nhìn thẳng và đủ sáng.");
      return null;
    }
    if (all.length > 1) {
      setScanError("Phát hiện nhiều khuôn mặt. Chỉ cho phép 1 người trong khung hình.");
      return null;
    }

    const one = all[0];
    const score = (one as any)?.detection?.score ?? 0;
    const box = (one as any)?.detection?.box;

    // Face size gate (tuỳ UI, laptop cam mờ thì nên >= 140)
    const minBox = 140;
    if (box?.width && box.width < minBox) {
      setScanError("Khuôn mặt quá xa. Hãy lại gần camera một chút.");
      return null;
    }

    if (score < 0.6) {
      setScanError("Ảnh hơi mờ/thiếu sáng. Hãy tăng sáng và giữ yên 1 giây.");
      return null;
    }

    return Array.from(one.descriptor);
  };

  /**
   * 2-frame stability: lấy 2 descriptor gần nhau
   * nếu lệch quá lớn -> yêu cầu chụp lại
   */
  const captureStableDescriptor = async (): Promise<number[] | null> => {
    const d1 = await captureOneDescriptor();
    if (!d1) return null;

    await sleep(250);

    const d2 = await captureOneDescriptor();
    if (!d2) return null;

    // ngưỡng stability (descriptor distance)
    // mờ/dao động quá => distance lớn
    const dist = euclideanDistance(d1, d2);
    if (dist > 0.6) {
      setScanError("Hình ảnh chưa ổn định (camera mờ/di chuyển). Hãy giữ yên và thử lại.");
      return null;
    }

    // chọn d2 làm mẫu cuối
    return d2;
  };

  const resetSamples = () => {
    setSamples([]);
    setScanMessage(null);
    setScanError(null);
  };

  // Capture mẫu (3 lần) rồi Save
  const handleCaptureSample = async () => {
    if (hasFaceEmbedding) return;

    if (!modelsLoaded) {
      setScanError("Model nhận diện chưa sẵn sàng.");
      return;
    }
    if (!isCameraOn || !videoRef.current) {
      setScanError("Camera chưa bật.");
      return;
    }
    if (isSaving) return;

    setScanError(null);
    setScanMessage(null);

    const descriptor = await captureStableDescriptor();
    if (!descriptor) return;

    setSamples((prev) => {
      const next = [...prev, descriptor];
      if (next.length >= targetSamples) {
        setScanMessage("Đã đủ mẫu. Bấm 'Lưu dữ liệu khuôn mặt' để hoàn tất.");
      } else {
        setScanMessage(`Đã lấy mẫu ${next.length}/${targetSamples}. Giữ yên và lấy thêm mẫu.`);
      }
      return next;
    });
  };

  // Save embeddings[]
  const handleSaveFace = async () => {
    if (hasFaceEmbedding) return;

    if (samples.length < targetSamples) {
      setScanError(`Chưa đủ mẫu (${samples.length}/${targetSamples}). Vui lòng lấy thêm.`);
      return;
    }

    try {
      setIsSaving(true);
      setScanError(null);
      setScanMessage(null);

      await profileApi.saveFaceEmbeddings(samples);

      setHasFaceEmbedding(true);
      setScanMessage("Đăng ký khuôn mặt thành công. Bạn có thể dùng để check-in/check-out.");
      stopCamera();
    } catch (err: any) {
      console.error(err);
      const msg = err?.response?.data?.message ?? "Lưu dữ liệu khuôn mặt thất bại.";
      setScanError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  // UI =============================
  if (loading) return <div className="p-8">Đang tải hồ sơ cá nhân...</div>;

  if (!profile) {
    return (
      <div className="p-8 text-red-600">
        Không tải được hồ sơ cá nhân. Vui lòng đăng nhập lại.
      </div>
    );
  }

  const avatarUrl = toAbsoluteUrl(profile.faceProfileUrl);

  return (
    <div className="px-8 py-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Hồ sơ cá nhân</h1>
          <p className="text-sm text-gray-500">
            Xem và cập nhật thông tin dùng cho chấm công.
          </p>
        </div>

        {/* Badge nhỏ màu cho đẹp */}
        <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium bg-sky-50 text-sky-700 border border-sky-100">
          <span className="h-2 w-2 rounded-full bg-sky-500" />
          Profile
        </span>
      </div>

      {/* Row 1: Info + Avatar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Info box */}
        <div className="lg:col-span-2 bg-white rounded-2xl shadow-sm border p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Thông tin nhân viên</h2>
            <span className="text-xs px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100">
              Đang hoạt động
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs text-gray-500">Họ và tên</label>
              <input
                value={profile.fullName}
                readOnly
                className="w-full rounded-xl border bg-gray-50 px-3 py-2"
              />
            </div>

            <div>
              <label className="text-xs text-gray-500">Email</label>
              <input
                value={profile.email}
                readOnly
                className="w-full rounded-xl border bg-gray-50 px-3 py-2"
              />
            </div>

            <div>
              <label className="text-xs text-gray-500">Phòng ban</label>
              <input
                value={profile.departmentName ?? "—"}
                readOnly
                className="w-full rounded-xl border bg-gray-50 px-3 py-2"
              />
            </div>

            <div>
              <label className="text-xs text-gray-500">Chức vụ</label>
              <input
                value={profile.positionName ?? "—"}
                readOnly
                className="w-full rounded-xl border bg-gray-50 px-3 py-2"
              />
            </div>

            <div>
              <label className="text-xs text-gray-500">Số điện thoại</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Nhập số điện thoại"
                className="w-full rounded-xl border bg-white px-3 py-2"
              />
              <p className="mt-1 text-[11px] text-gray-400">
                Bạn có thể tự cập nhật số điện thoại của mình.
              </p>
            </div>

            <div>
              <label className="text-xs text-gray-500">Dữ liệu khuôn mặt</label>
              <input
                value={hasFaceEmbedding ? "Đã có" : "Chưa có"}
                readOnly
                className={`w-full rounded-xl border px-3 py-2 ${
                  hasFaceEmbedding
                    ? "bg-green-50 border-green-200 text-green-800"
                    : "bg-gray-50"
                }`}
              />
            </div>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              onClick={handleUpdatePhone}
              disabled={isUpdating}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm disabled:opacity-50"
            >
              {isUpdating ? "Đang cập nhật..." : "Lưu thông tin cá nhân"}
            </button>

            {updateMsg && (
              <span className="text-sm text-green-700">{updateMsg}</span>
            )}
            {updateErr && (
              <span className="text-sm text-red-600">{updateErr}</span>
            )}
          </div>
        </div>

        {/* Avatar box */}
        <div className="bg-white rounded-2xl shadow-sm border p-6 flex flex-col items-center">
          <div className="w-24 h-24 rounded-full overflow-hidden mb-3 bg-gray-100 ring-4 ring-sky-50">
            {avatarUrl ? (
              <img src={avatarUrl} className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-gray-500 text-3xl">
                {profile.fullName?.[0] ?? "?"}
              </div>
            )}
          </div>

          <p className="font-semibold">{profile.fullName}</p>
          <p className="text-xs text-gray-500">Nhân viên</p>
        </div>
      </div>

      {/* Face embedding box */}
      <div className="bg-white rounded-2xl shadow-sm border p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="font-semibold">Đăng ký khuôn mặt</h2>
            <p className="text-xs text-gray-500">
              Hệ thống sẽ lấy {targetSamples} mẫu (nhẹ nhưng ổn định) để check-in/check-out.
            </p>
          </div>
          <span className="px-3 py-1 text-xs bg-violet-50 text-violet-700 rounded-full border border-violet-100">
            Face-api.js · TinyFaceDetector
          </span>
        </div>

        {hasFaceEmbedding ? (
          <div className="border bg-green-50 border-green-200 rounded-xl p-4 flex gap-3">
            <div className="w-8 h-8 rounded-full bg-green-500 text-white flex items-center justify-center">
              ✓
            </div>
            <div>
              <p className="text-sm font-medium text-green-800">
                Bạn đã đăng ký khuôn mặt thành công.
              </p>
              <p className="text-xs text-green-700">
                Khi check-in/check-out, hệ thống sẽ xác thực khuôn mặt + GPS.
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Camera */}
            <div className="md:col-span-2">
              <div className="border-2 border-dashed h-64 rounded-xl flex items-center justify-center bg-gray-50 overflow-hidden relative">
                <video
                  ref={videoRef}
                  className="w-full h-full object-cover"
                  muted
                  autoPlay
                />
                {!isCameraOn && (
                  <div className="absolute text-gray-400">Camera chưa bật</div>
                )}
              </div>

              <div className="flex flex-wrap gap-3 mt-4 items-center">
                {!isCameraOn ? (
                  <button
                    onClick={() => {
                      resetSamples();
                      startCamera();
                    }}
                    className="px-4 py-2 bg-blue-600 text-white rounded-xl text-sm"
                  >
                    Bật camera
                  </button>
                ) : (
                  <button
                    onClick={stopCamera}
                    className="px-4 py-2 bg-gray-200 text-gray-700 rounded-xl text-sm"
                  >
                    Tắt camera
                  </button>
                )}

                <button
                  onClick={handleCaptureSample}
                  disabled={!isCameraOn || !modelsLoaded || isSaving}
                  className="px-4 py-2 border border-sky-600 text-sky-700 rounded-xl text-sm disabled:opacity-50"
                >
                  Lấy mẫu ({samples.length}/{targetSamples})
                </button>

                <button
                  onClick={handleSaveFace}
                  disabled={samples.length < targetSamples || isSaving}
                  className="px-4 py-2 bg-emerald-600 text-white rounded-xl text-sm disabled:opacity-50"
                >
                  {isSaving ? "Đang lưu..." : "Lưu dữ liệu khuôn mặt"}
                </button>

                <span className="text-xs text-gray-500">
                  {modelsLoaded ? "Model sẵn sàng" : "Đang tải model..."}
                </span>
              </div>

              {scanError && (
                <p className="mt-2 text-xs text-red-600">{scanError}</p>
              )}
              {scanMessage && (
                <p className="mt-2 text-xs text-green-700">{scanMessage}</p>
              )}
            </div>

            {/* Hướng dẫn */}
            <div className="text-xs text-gray-600 space-y-2">
              <h3 className="font-semibold text-sm">Gợi ý để ít lỗi:</h3>
              <ul className="list-disc list-inside space-y-1">
                <li>Ngồi gần camera, ánh sáng đủ.</li>
                <li>Giữ yên 1 giây khi bấm “Lấy mẫu”.</li>
                <li>Không để thêm người trong khung hình.</li>
                <li>Nếu cam hơi mờ: tăng sáng màn hình hoặc đèn phòng.</li>
              </ul>

              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] text-slate-500">Trạng thái mẫu</div>
                <div className="mt-1 text-sm font-semibold text-slate-800">
                  {samples.length}/{targetSamples}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ProfilePage;
