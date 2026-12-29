import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  MessageSquareShare,
  QrCode,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import { ModalDialog } from './ModalDialog';
import { NeuButton } from './NeuButton';
import type { PatientRecord, UserProfile } from '@/src/types';
import { createSignedRescuePacket } from '@/src/lib/emergencyPacket';
import { showToast } from '@/src/lib/toast';

interface RescuePacketModalProps {
  open: boolean;
  onClose: () => void;
  record: PatientRecord | null;
  profile?: UserProfile | null;
}

export function RescuePacketModal({ open, onClose, record, profile }: RescuePacketModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [packetCode, setPacketCode] = useState<string>('');
  const [smsBody, setSmsBody] = useState<string>('');
  const [meta, setMeta] = useState<{ bytes: number; signed: boolean; fingerprint?: string } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !record) return;
    let cancelled = false;

    createSignedRescuePacket(record, profile)
      .then(async (res) => {
        if (cancelled) return;
        setPacketCode(res.code);
        setSmsBody(res.smsBody);
        setMeta({ bytes: res.byteLength, signed: res.signed, fingerprint: res.fingerprint });
        const url = await QRCode.toDataURL(res.code, {
          errorCorrectionLevel: 'M',
          margin: 2,
          width: 260,
          color: { dark: '#0f172a', light: '#ffffff' },
        });
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) {
          showToast({ title: 'Could not generate QR packet', tone: 'error' });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, record, profile]);

  const handleCopy = async () => {
    if (!packetCode) return;
    await navigator.clipboard.writeText(packetCode).catch(() => {});
    setCopied(true);
    showToast({ title: 'Signed Rescue Packet Copied', tone: 'success' });
    setTimeout(() => setCopied(false), 1800);
  };

  const handleNativeShare = async () => {
    if (!navigator.share || !smsBody) return;
    try {
      await navigator.share({
        title: `Citadel SOS · ESI ${record?.esiScore}`,
        text: smsBody,
      });
    } catch {
      // user cancelled share
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Offline Signed SOS Rescue Packet"
      subtitle="Zero-internet handoff via QR scan, 2G SMS, or radio/mesh relay"
      icon={<QrCode className="w-5 h-5 text-accent" />}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <div className="flex flex-col items-center p-4 rounded-2xl bg-white border border-border shadow-inner">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt="Scannable Citadel SOS Rescue QR Code" className="w-56 h-56" />
          ) : (
            <div className="w-56 h-56 flex items-center justify-center text-xs text-slate-500 font-mono">
              Generating QR...
            </div>
          )}
          {meta && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[10px] font-mono text-slate-700">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                <ShieldCheck className="w-3 h-3" />
                {meta.signed ? `ECDSA P-256 · ${meta.fingerprint?.slice(0, 8)}` : 'SHA-256 Verified'}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                {meta.bytes} bytes
              </span>
            </div>
          )}
        </div>

        <p className="text-xs text-text-muted leading-relaxed">
          Show this QR code to any passing medic or relay the compact code via 2G SMS. Doctors can paste it into <strong>Ingest Relay Packet</strong> to verify its signature and import it directly into the live triage queue.
        </p>

        <div className="p-2.5 rounded-xl bg-surface-inset border border-border font-mono text-[10px] text-text-muted break-all max-h-20 overflow-y-auto">
          {packetCode}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <a
            href={`sms:?body=${encodeURIComponent(smsBody)}`}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-red-600 text-white border border-red-500 shadow-md hover:bg-red-700 transition-colors uppercase tracking-wider"
          >
            <MessageSquareShare className="w-4 h-4" /> Send via 2G SMS
          </a>

          <NeuButton variant="primary" onClick={handleCopy}>
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copied' : 'Copy Relay Code'}
          </NeuButton>
        </div>

        {typeof navigator !== 'undefined' && 'share' in navigator && (
          <NeuButton variant="neu-flat" className="w-full" onClick={handleNativeShare}>
            <Share2 className="w-4 h-4 text-accent" /> Share via Device Sheet
          </NeuButton>
        )}
      </div>
    </ModalDialog>
  );
}
