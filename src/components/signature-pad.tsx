"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Eraser } from "lucide-react";
import { useT } from "@/lib/i18n/provider";
import { saveSignature } from "@/app/(app)/rentals/[id]/handover/actions";

// A finger/mouse signature pad. Captures a transparent PNG and stores it on the
// rental via a server action. Already-signed rentals show a confirmation with a
// "sign again" option.
export function SignaturePad({ rentalId, signerName, initialSigned }: { rentalId: string; signerName: string; initialSigned?: boolean }) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  const [signed, setSigned] = useState(!!initialSigned);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || signed) return;
    const ratio = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, rect.width * ratio);
    canvas.height = Math.max(1, rect.height * ratio);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111827";
  }, [signed]);

  function pos(e: React.PointerEvent) {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function down(e: React.PointerEvent) {
    e.preventDefault();
    const ctx = canvasRef.current!.getContext("2d")!;
    const p = pos(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    drawing.current = true;
    try { (e.target as Element).setPointerCapture(e.pointerId); } catch {}
  }
  function move(e: React.PointerEvent) {
    if (!drawing.current) return;
    const ctx = canvasRef.current!.getContext("2d")!;
    const p = pos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    dirty.current = true;
  }
  function up() { drawing.current = false; }

  function clear() {
    const canvas = canvasRef.current!;
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
    dirty.current = false;
    setErr(null);
  }

  async function save() {
    if (!dirty.current) { setErr(t("Please sign first.")); return; }
    setSaving(true); setErr(null);
    try {
      const dataUrl = canvasRef.current!.toDataURL("image/png");
      const res = await saveSignature(rentalId, dataUrl, signerName);
      if (res?.error) setErr(res.error);
      else setSigned(true);
    } catch {
      setErr(t("Couldn't save the signature."));
    }
    setSaving(false);
  }

  if (signed) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40">
        <Check className="h-4 w-4" /> {t("Signed by")} {signerName || t("the renter")}
        <button type="button" onClick={() => { dirty.current = false; setSigned(false); }} className="underline hover:no-underline">{t("Sign again")}</button>
      </div>
    );
  }

  return (
    <div>
      <p className="mb-1.5 text-sm font-medium">{t("Renter's signature")}</p>
      <canvas
        ref={canvasRef}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={up}
        className="h-40 w-full touch-none rounded-xl border border-border bg-white"
      />
      {err && <p className="mt-1 text-xs text-rose-600">{err}</p>}
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={clear} className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-sm font-medium transition hover:bg-muted">
          <Eraser className="h-4 w-4" /> {t("Clear")}
        </button>
        <button type="button" onClick={save} disabled={saving} className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-60">
          <Check className="h-4 w-4" /> {saving ? t("Saving…") : t("Save signature")}
        </button>
      </div>
    </div>
  );
}
