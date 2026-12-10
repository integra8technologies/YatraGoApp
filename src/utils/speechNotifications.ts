// src/utils/speechNotifications.ts
import * as Speech from 'expo-speech';
import type { NotificationLanguage } from '@/utils/predictiveNotifications';

export const LANGUAGE_TO_SPEECH_LOCALE: Record<NotificationLanguage, string> = {
  en: 'en-US',
  si: 'si-LK',
  ta: 'ta-LK',
};

export interface SpeakNotificationCallbacks {
  onStart?: () => void;
  onFinishOrStop?: () => void;
  onFallbackToBanner?: (reason: string) => void;
}

function normalizeVoiceLang(lang: string | undefined): string {
  return String(lang || '')
    .replace(/_/g, '-')
    .toLowerCase()
    .trim();
}

function hasSpeechRuntime(): boolean {
  return Boolean(Speech && typeof Speech.speak === 'function');
}

export async function findMatchingVoiceForLanguage(
  language: NotificationLanguage
): Promise<{
  hasVoicesList: boolean;
  voiceIdentifier?: string;
  isSupported: boolean;
}> {
  const targetLocale = LANGUAGE_TO_SPEECH_LOCALE[language];
  const targetNorm = normalizeVoiceLang(targetLocale);
  const langPrefix = language.toLowerCase();

  if (!hasSpeechRuntime() || typeof Speech.getAvailableVoicesAsync !== 'function') {
    return { hasVoicesList: false, isSupported: true };
  }

  try {
    const voices = await Speech.getAvailableVoicesAsync();
    if (!Array.isArray(voices) || voices.length === 0) {
      return { hasVoicesList: false, isSupported: true };
    }

    const exactMatch = voices.find(
      (v) => normalizeVoiceLang(v.language) === targetNorm
    );
    if (exactMatch) {
      return {
        hasVoicesList: true,
        voiceIdentifier: exactMatch.identifier,
        isSupported: true,
      };
    }

    const prefixMatch = voices.find((v) => {
      const norm = normalizeVoiceLang(v.language);
      return norm === langPrefix || norm.startsWith(`${langPrefix}-`);
    });
    if (prefixMatch) {
      return {
        hasVoicesList: true,
        voiceIdentifier: prefixMatch.identifier,
        isSupported: true,
      };
    }

    if (language === 'si' || language === 'ta') {
      return { hasVoicesList: true, isSupported: false };
    }

    return { hasVoicesList: true, isSupported: true };
  } catch {
    return { hasVoicesList: false, isSupported: true };
  }
}

export async function stopActiveSpeech(): Promise<void> {
  if (!hasSpeechRuntime() || typeof Speech.stop !== 'function') {
    return;
  }
  try {
    await Speech.stop();
  } catch {
    // Ignore errors when stopping idle speech
  }
}

export async function speakNotificationMessage(
  text: string,
  language: NotificationLanguage,
  callbacks: SpeakNotificationCallbacks = {}
): Promise<boolean> {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    callbacks.onFallbackToBanner?.('empty_speech_text');
    return false;
  }

  if (!hasSpeechRuntime()) {
    callbacks.onFinishOrStop?.();
    callbacks.onFallbackToBanner?.('speech_module_unavailable');
    return false;
  }

  const locale = LANGUAGE_TO_SPEECH_LOCALE[language] || 'en-US';
  const maxLen =
    typeof Speech.maxSpeechInputLength === 'number' && Speech.maxSpeechInputLength > 0
      ? Speech.maxSpeechInputLength
      : 3500;
  const boundedText = cleanText.slice(0, maxLen);

  await stopActiveSpeech();

  const voiceCheck = await findMatchingVoiceForLanguage(language);
  if (!voiceCheck.isSupported) {
    callbacks.onFinishOrStop?.();
    callbacks.onFallbackToBanner?.(`no_tts_voice_for_${locale}`);
    return false;
  }

  let settled = false;

  try {
    Speech.speak(boundedText, {
      language: locale,
      voice: voiceCheck.voiceIdentifier,
      pitch: 1.0,
      rate: 0.98,
      onStart: () => {
        callbacks.onStart?.();
      },
      onDone: () => {
        if (!settled) {
          settled = true;
          callbacks.onFinishOrStop?.();
        }
      },
      onStopped: () => {
        if (!settled) {
          settled = true;
          callbacks.onFinishOrStop?.();
        }
      },
      onError: () => {
        if (!settled) {
          settled = true;
          callbacks.onFinishOrStop?.();
          callbacks.onFallbackToBanner?.(`tts_error_for_${locale}`);
        }
      },
    });
    callbacks.onStart?.();
    return true;
  } catch {
    callbacks.onFinishOrStop?.();
    callbacks.onFallbackToBanner?.(`tts_exception_for_${locale}`);
    return false;
  }
}