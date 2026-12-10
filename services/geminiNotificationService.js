// services/geminiNotificationService.js
// Non-chat predictive push & voice notification formatter powered by @google/genai (gemini-4-hydrogen)
// with strict JSON responseSchema, multilingual support (en, si, ta), and an EventEmitter.

const { EventEmitter } = require('events');
const { GoogleGenAI, Type } = require('@google/genai');

const GEMINI_MODEL = 'gemini-4-hydrogen';
const DEFAULT_STOP_UPDATE_COOLDOWN_MS = 25000;

const SUPPORTED_LANGUAGES = {
  en: { code: 'en', label: 'English', nativeLabel: 'English', speechLocale: 'en-US' },
  si: { code: 'si', label: 'Sinhala', nativeLabel: 'සිංහල', speechLocale: 'si-LK' },
  ta: { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', speechLocale: 'ta-LK' },
};

const notificationEmitter = new EventEmitter();
notificationEmitter.setMaxListeners(50);

const NOTIFICATION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    notificationType: {
      type: Type.STRING,
      enum: ['welcome', 'destination_stops', 'stop_arrivals', 'no_buses', 'bus_activity'],
      description: 'Type of predictive transit notification.',
    },
    language: {
      type: Type.STRING,
      enum: ['en', 'si', 'ta'],
      description: 'Target language code (en, si, or ta).',
    },
    title: {
      type: Type.STRING,
      description: 'Concise push notification title in the target language (max 65 characters).',
    },
    body: {
      type: Type.STRING,
      description:
        'Clear push notification body in the target language using ONLY verified stop names, bus numbers, distances, speeds, ETAs, and arrival clock times from the input JSON.',
    },
    speechText: {
      type: Type.STRING,
      description:
        'Natural spoken announcement in the target language for TTS playback, using ONLY verified names, stops, distances, speeds, ETAs, and clock times.',
    },
    languagePrompt: {
      type: Type.STRING,
      description:
        'Short prompt in the target language asking the user to choose English, Sinhala, or Tamil.',
    },
    deliveryPrompt: {
      type: Type.STRING,
      description:
        'Short prompt in the target language asking the user to choose Notification or Voice delivery mode.',
    },
    priority: {
      type: Type.STRING,
      enum: ['low', 'normal', 'high'],
      description: 'Urgency (high if a bus is 5 min or less away, normal otherwise).',
    },
    highlights: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        'Up to 3 concise single-line highlights in the target language summarizing verified stops or approaching buses in arrival order.',
    },
  },
  required: [
    'notificationType',
    'language',
    'title',
    'body',
    'speechText',
    'languagePrompt',
    'deliveryPrompt',
    'priority',
    'highlights',
  ],
};

const SYSTEM_INSTRUCTION = [
  'You are the YatraGo Predictive Transit Notification & Voice Formatter.',
  'You generate non-chat, mobile push and TTS voice payloads strictly in JSON matching the responseSchema.',
  'Rules you MUST obey:',
  '1. Never act conversational or invite chat replies.',
  '2. Write title, body, speechText, languagePrompt, deliveryPrompt, and highlights in the requested targetLanguage (en = English, si = Sinhala, ta = Tamil).',
  '3. ONLY use the exact user name, bus stop names, route numbers, bus numbers, distances, speeds (km/h), ETA minutes, and predicted arrival clock times supplied in verifiedData.',
  '4. NEVER invent, guess, alter, or extrapolate any time, speed, distance, bus number, or bus stop name.',
  '5. Format title and body cleanly with short, scannable lines — never a dense wall of text. Keep body to 1 concise summary line, and put per-item details in highlights.',
  '6. For stop_arrivals, preserve the exact arrival order provided (earliest ETA first, up to 3 buses) in both highlights and speechText.',
  '7. For bus_activity, clearly highlight Bus Number, Route/Nearest Stop, Speed, and (when present) Distance, ETA, and Predicted Arrival Time.',
  '8. Keep title <= 65 characters, body <= 160 characters, and do not use markdown.',
].join('\n');

let cachedAiClient = null;
let cachedApiKey = null;

function normalizeLanguage(language) {
  const code = String(language || 'en').toLowerCase().trim();
  if (code === 'si' || code === 'si-lk' || code === 'sinhala') return 'si';
  if (code === 'ta' || code === 'ta-lk' || code === 'tamil') return 'ta';
  return 'en';
}

function getGenAIClient() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;

  if (!cachedAiClient || cachedApiKey !== apiKey) {
    cachedAiClient = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }
  return cachedAiClient;
}

function getLocalizedPrompts(lang) {
  if (lang === 'si') {
    return {
      languagePrompt: 'ඔබ කැමති භාෂාව තෝරන්න: English, සිංහල, හෝ தமிழ்.',
      deliveryPrompt: 'ඇඟවීම් ලබා ගැනීමට Notification (පණිවිඩ) හෝ Voice (හඬ) තෝරන්න.',
    };
  }
  if (lang === 'ta') {
    return {
      languagePrompt: 'உங்கள் விருப்ப மொழியைத் தேர்ந்தெடுக்கவும்: English, සිංහල, அல்லது தமிழ்.',
      deliveryPrompt: 'அறிவிப்புகளைப் பெற Notification (அறிவிப்பு) அல்லது Voice (குரல்) என்பதைத் தேர்ந்தெடுக்கவும்.',
    };
  }
  return {
    languagePrompt: 'Choose your preferred language: English, Sinhala, or Tamil.',
    deliveryPrompt: 'Choose how you want alerts delivered: Notification or Voice.',
  };
}

function buildFallbackNotification(kind, payload, rawLanguage = 'en') {
  const lang = normalizeLanguage(rawLanguage);
  const prompts = getLocalizedPrompts(lang);

  if (kind === 'welcome') {
    const name = payload.firstName || payload.fullName || 'Commuter';
    if (lang === 'si') {
      const title = `නැවත සාදරයෙන් පිළිගනිමු, ${name}!`.slice(0, 65);
      const body = 'සජීවී GPS හඹා යෑම සක්‍රීයයි. බස් නැවතුම් සහ ළඟා වන බස් රථ බැලීමට ගමනාන්තයක් තෝරන්න.';
      return {
        notificationType: 'welcome',
        language: 'si',
        title,
        body,
        speechText: `${title} ${body}`,
        ...prompts,
        priority: 'normal',
        highlights: ['GPS ස්ථාන සේවාව සක්‍රීයයි'],
      };
    }
    if (lang === 'ta') {
      const title = `மீண்டும் வரவேற்கிறோம், ${name}!`.slice(0, 65);
      const body = 'நேரடி GPS கண்காணிப்பு இயக்கத்தில் உள்ளது. பேருந்து நிறுத்தங்களைப் பார்க்க இலக்கைத் தேர்ந்தெடுக்கவும்.';
      return {
        notificationType: 'welcome',
        language: 'ta',
        title,
        body,
        speechText: `${title} ${body}`,
        ...prompts,
        priority: 'normal',
        highlights: ['GPS இருப்பிட கண்காணிப்பு இயக்கத்தில் உள்ளது'],
      };
    }
    const title = `Welcome back, ${name}!`.slice(0, 65);
    const body =
      'Live GPS tracking is active. Pick a destination to view matching bus stops and approaching buses.';
    return {
      notificationType: 'welcome',
      language: 'en',
      title,
      body,
      speechText: `${title} ${body}`,
      ...prompts,
      priority: 'normal',
      highlights: ['Location tracking started'],
    };
  }

  if (kind === 'destination_stops') {
    const stops = Array.isArray(payload.availableStops) ? payload.availableStops : [];
    const destName = payload.destinationName || 'your destination';
    const topStops = stops.slice(0, 3);
    const stopNames = topStops.map((s) => s.name).join(', ');
    const radiusKm = Math.round((payload.radiusMeters || 1000) / 100) / 10;

    if (stops.length === 0) {
      if (lang === 'si') {
        const body = `${destName} සඳහා ${radiusKm} km ඇතුළත ගැලපෙන බස් නැවතුම් හමු නොවීය.`;
        return {
          notificationType: 'destination_stops',
          language: 'si',
          title: 'ආසන්න බස් නැවතුම් හමු නොවීය',
          body,
          speechText: body,
          ...prompts,
          priority: 'low',
          highlights: ['සෙවුම් දුර වැඩි කර නැවත පරීක්ෂා කරන්න'],
        };
      }
      if (lang === 'ta') {
        const body = `${destName} செல்ல ${radiusKm} km சுற்றளவில் பேருந்து நிறுத்தங்கள் இல்லை.`;
        return {
          notificationType: 'destination_stops',
          language: 'ta',
          title: 'அருகில் நிறுத்தங்கள் இல்லை',
          body,
          speechText: body,
          ...prompts,
          priority: 'low',
          highlights: ['தேடல் தூரத்தை அதிகரித்து முயற்சிக்கவும்'],
        };
      }
      const body = `No matching route bus stops were found for ${destName} within ${radiusKm} km.`;
      return {
        notificationType: 'destination_stops',
        language: 'en',
        title: 'No Stops Found Near You',
        body,
        speechText: body,
        ...prompts,
        priority: 'low',
        highlights: ['Try increasing the search radius on the map'],
      };
    }

    const highlights = topStops.map(
      (s) => `${s.name} (${s.distanceText}${s.routeNumber ? ` • Route ${s.routeNumber}` : ''})`
    );

    if (lang === 'si') {
      const title = `${destName} සඳහා බස් නැවතුම් ${stops.length}`.slice(0, 65);
      const body = `ලබා ගත හැකි නැවතුම්: ${stopNames}. බස් වේලාවන් සඳහා නැවතුමක් තෝරන්න.`;
      return {
        notificationType: 'destination_stops',
        language: 'si',
        title,
        body,
        speechText: `${destName} සඳහා ලබා ගත හැකි බස් නැවතුම්: ${stopNames}.`,
        ...prompts,
        priority: 'normal',
        highlights,
      };
    }
    if (lang === 'ta') {
      const title = `${destName} பேருந்து நிறுத்தங்கள்: ${stops.length}`.slice(0, 65);
      const body = `கிடைக்கும் நிறுத்தங்கள்: ${stopNames}. நேரங்களைப் பார்க்க நிறுத்தத்தைத் தட்டவும்.`;
      return {
        notificationType: 'destination_stops',
        language: 'ta',
        title,
        body,
        speechText: `${destName} செல்ல கிடைக்கும் பேருந்து நிறுத்தங்கள்: ${stopNames}.`,
        ...prompts,
        priority: 'normal',
        highlights,
      };
    }
    const title = `${stops.length} Bus Stop${stops.length > 1 ? 's' : ''} for ${destName}`.slice(0, 65);
    const body = `Available stops: ${stopNames}${stops.length > 3 ? ` (+${stops.length - 3} more)` : ''}. Tap a stop for live bus ETAs.`;
    return {
      notificationType: 'destination_stops',
      language: 'en',
      title,
      body,
      speechText: `Available bus stops for ${destName}: ${stopNames}.`,
      ...prompts,
      priority: 'normal',
      highlights,
    };
  }

  if (kind === 'bus_activity') {
    const busNum = payload.busNumber || 'Bus';
    const routeNum = payload.route?.routeNumber ? `Route ${payload.route.routeNumber}` : '';
    const speedKmh = Number.isFinite(Number(payload.speedKmh)) ? Number(payload.speedKmh) : 0;
    const statusLabel = payload.status || 'active';
    const nearestStop = payload.nearestStopName || '';
    const pred = payload.prediction;
    const targetName = payload.target?.name || '';

    const scannableHighlights = [
      `Bus: ${busNum}${routeNum ? ` (${routeNum})` : ''}`,
      `Speed: ${speedKmh} km/h • Status: ${statusLabel}`,
      pred
        ? `ETA to ${targetName || 'Target'}: ${pred.etaMinutes} min (${pred.predictedArrivalTime}) • ${pred.distanceText}`
        : nearestStop
        ? `Near: ${nearestStop}`
        : `Live GPS tracking active`,
    ].slice(0, 3);

    if (lang === 'si') {
      const title = `බස් ${busNum}${routeNum ? ` • ${routeNum}` : ''}`.slice(0, 65);
      const body = pred
        ? `${targetName || 'නැවතුම'} වෙත: මිනිත්තු ${pred.etaMinutes} (${pred.predictedArrivalTime}) • ${pred.distanceText}`
        : nearestStop
        ? `ආසන්න නැවතුම: ${nearestStop} • වේගය ${speedKmh} km/h`
        : `වේගය: ${speedKmh} km/h • තත්ත්වය: ${statusLabel}`;
      const speechText = pred
        ? `බස් ${busNum}. වේගය පැයට කිලෝමීටර ${speedKmh}. ${targetName || 'ගමනාන්තය'} වෙත දුර ${pred.distanceText}, මිනිත්තු ${pred.etaMinutes} කින් ${pred.predictedArrivalTime} ට ළඟා වේ.`
        : `බස් ${busNum}. වේගය පැයට කිලෝමීටර ${speedKmh}. ${nearestStop ? `දැනට ${nearestStop} අසල ඇත.` : ''}`;
      return {
        notificationType: 'bus_activity',
        language: 'si',
        title,
        body,
        speechText,
        ...prompts,
        priority: pred && pred.etaMinutes <= 5 ? 'high' : 'normal',
        highlights: scannableHighlights,
      };
    }

    if (lang === 'ta') {
      const title = `பேருந்து ${busNum}${routeNum ? ` • ${routeNum}` : ''}`.slice(0, 65);
      const body = pred
        ? `${targetName || 'இலக்கு'}: ${pred.etaMinutes} நிமிடம் (${pred.predictedArrivalTime}) • ${pred.distanceText}`
        : nearestStop
        ? `அருகில்: ${nearestStop} • வேகம் ${speedKmh} km/h`
        : `வேகம்: ${speedKmh} km/h • நிலை: ${statusLabel}`;
      const speechText = pred
        ? `பேருந்து ${busNum}. வேகம் மணிக்கு ${speedKmh} கிலோமீட்டர். ${targetName || 'இலக்கு'} தூரம் ${pred.distanceText}, ${pred.etaMinutes} நிமிடங்களில் ${pred.predictedArrivalTime} மணிக்கு வரும்.`
        : `பேருந்து ${busNum}. வேகம் மணிக்கு ${speedKmh} கிலோமீட்டர். ${nearestStop ? `தற்போது ${nearestStop} அருகில் உள்ளது.` : ''}`;
      return {
        notificationType: 'bus_activity',
        language: 'ta',
        title,
        body,
        speechText,
        ...prompts,
        priority: pred && pred.etaMinutes <= 5 ? 'high' : 'normal',
        highlights: scannableHighlights,
      };
    }

    const title = `Bus ${busNum}${routeNum ? ` • ${routeNum}` : ''} Live`.slice(0, 65);
    const body = pred
      ? `Heading to ${targetName || 'stop'} • ${pred.etaMinutes} min (${pred.predictedArrivalTime})`
      : nearestStop
      ? `Currently near ${nearestStop} • ${speedKmh} km/h`
      : `Live speed ${speedKmh} km/h • Status: ${statusLabel}`;
    const speechText = pred
      ? `Bus ${busNum}, moving at ${speedKmh} kilometers per hour. Distance to ${targetName || 'target'} is ${pred.distanceText}, arriving in ${pred.etaMinutes} minutes at ${pred.predictedArrivalTime}.`
      : `Bus ${busNum}, moving at ${speedKmh} kilometers per hour.${nearestStop ? ` Currently near ${nearestStop}.` : ''}`;

    return {
      notificationType: 'bus_activity',
      language: 'en',
      title,
      body,
      speechText,
      ...prompts,
      priority: pred && pred.etaMinutes <= 5 ? 'high' : 'normal',
      highlights: scannableHighlights,
    };
  }

  // stop_arrivals / no_buses
  const stopName = payload.stop?.name || 'Selected Bus Stop';
  const arrivals = Array.isArray(payload.approachingBuses) ? payload.approachingBuses : [];
  if (arrivals.length === 0) {
    if (lang === 'si') {
      const body = `${stopName} වෙත දැනට ළඟා වන සක්‍රීය බස් රථ නොමැත.`;
      return {
        notificationType: 'no_buses',
        language: 'si',
        title: 'ළඟා වන බස් රථ නොමැත',
        body,
        speechText: body,
        ...prompts,
        priority: 'low',
        highlights: [stopName],
      };
    }
    if (lang === 'ta') {
      const body = `${stopName} நிறுத்தத்திற்கு தற்போது வரும் பேருந்துகள் எதுவும் இல்லை.`;
      return {
        notificationType: 'no_buses',
        language: 'ta',
        title: 'வரும் பேருந்துகள் இல்லை',
        body,
        speechText: body,
        ...prompts,
        priority: 'low',
        highlights: [stopName],
      };
    }
    const body = `No active buses are currently approaching ${stopName}. Live monitoring remains active.`;
    return {
      notificationType: 'no_buses',
      language: 'en',
      title: 'No Approaching Buses',
      body,
      speechText: body,
      ...prompts,
      priority: 'low',
      highlights: [`Monitoring ${stopName}`],
    };
  }

  const nextBus = arrivals[0];
  const isImminent = nextBus.etaMinutes <= 5;
  const highlights = arrivals.map(
    (b) =>
      `Bus ${b.busNumber}: ${b.etaMinutes} min (${b.predictedArrivalTime}) • ${b.distanceText} • ${b.speedKmh} km/h`
  );

  if (lang === 'si') {
    const title = `බස් ${nextBus.busNumber} • ${nextBus.predictedArrivalTime}`.slice(0, 65);
    const body = `${stopName}: බස් ${nextBus.busNumber} (${nextBus.distanceText}, ${nextBus.speedKmh} km/h) මිනිත්තු ${nextBus.etaMinutes} කින් (${nextBus.predictedArrivalTime}).`;
    const speechParts = arrivals.map(
      (b) =>
        `බස් ${b.busNumber}, දුර ${b.distanceText}, වේගය පැයට කිලෝමීටර ${b.speedKmh}, මිනිත්තු ${b.etaMinutes} කින් ${b.predictedArrivalTime} ට ළඟා වේ`
    );
    return {
      notificationType: 'stop_arrivals',
      language: 'si',
      title,
      body,
      speechText: `${stopName} වෙත ළඟා වන බස් රථ: ${speechParts.join('. ')}.`,
      ...prompts,
      priority: isImminent ? 'high' : 'normal',
      highlights,
    };
  }

  if (lang === 'ta') {
    const title = `பேருந்து ${nextBus.busNumber} • ${nextBus.predictedArrivalTime}`.slice(0, 65);
    const body = `${stopName}: பேருந்து ${nextBus.busNumber} (${nextBus.distanceText}, ${nextBus.speedKmh} km/h) ${nextBus.etaMinutes} நிமிடங்களில் (${nextBus.predictedArrivalTime}).`;
    const speechParts = arrivals.map(
      (b) =>
        `பேருந்து ${b.busNumber}, தூரம் ${b.distanceText}, வேகம் மணிக்கு ${b.speedKmh} கிலோமீட்டர், ${b.etaMinutes} நிமிடங்களில் ${b.predictedArrivalTime} மணிக்கு வரும்`
    );
    return {
      notificationType: 'stop_arrivals',
      language: 'ta',
      title,
      body,
      speechText: `${stopName} நிறுத்தத்திற்கு வரும் பேருந்துகள்: ${speechParts.join('. ')}.`,
      ...prompts,
      priority: isImminent ? 'high' : 'normal',
      highlights,
    };
  }

  const speechParts = arrivals.map(
    (b) =>
      `Bus ${b.busNumber}, ${b.distanceText} away at ${b.speedKmh} kilometers per hour, arriving in ${b.etaMinutes} minutes at ${b.predictedArrivalTime}`
  );
  return {
    notificationType: 'stop_arrivals',
    language: 'en',
    title: `${nextBus.busNumber} arriving at ${nextBus.predictedArrivalTime}`.slice(0, 65),
    body: `Next to ${stopName}: Bus ${nextBus.busNumber} (${nextBus.distanceText}, ${nextBus.speedKmh} km/h) in ${nextBus.etaMinutes} min (${nextBus.predictedArrivalTime}).`,
    speechText: `Approaching ${stopName}: ${speechParts.join('. ')}.`,
    ...prompts,
    priority: isImminent ? 'high' : 'normal',
    highlights,
  };
}

function sanitizeNotificationOutput(parsed, fallbackKind, payload, rawLanguage = 'en') {
  const lang = normalizeLanguage(rawLanguage);
  const fallback = buildFallbackNotification(fallbackKind, payload, lang);
  if (!parsed || typeof parsed !== 'object') return fallback;

  const allowedTypes = new Set([
    'welcome',
    'destination_stops',
    'stop_arrivals',
    'no_buses',
    'bus_activity',
  ]);
  const allowedPriorities = new Set(['low', 'normal', 'high']);

  const notificationType = allowedTypes.has(parsed.notificationType)
    ? parsed.notificationType
    : fallback.notificationType;
  const title =
    typeof parsed.title === 'string' && parsed.title.trim()
      ? parsed.title.trim().slice(0, 90)
      : fallback.title;
  const body =
    typeof parsed.body === 'string' && parsed.body.trim()
      ? parsed.body.trim().slice(0, 260)
      : fallback.body;
  const speechText =
    typeof parsed.speechText === 'string' && parsed.speechText.trim()
      ? parsed.speechText.trim().slice(0, 480)
      : fallback.speechText;
  const languagePrompt =
    typeof parsed.languagePrompt === 'string' && parsed.languagePrompt.trim()
      ? parsed.languagePrompt.trim().slice(0, 140)
      : fallback.languagePrompt;
  const deliveryPrompt =
    typeof parsed.deliveryPrompt === 'string' && parsed.deliveryPrompt.trim()
      ? parsed.deliveryPrompt.trim().slice(0, 140)
      : fallback.deliveryPrompt;
  const priority = allowedPriorities.has(parsed.priority)
    ? parsed.priority
    : fallback.priority;
  const highlights = Array.isArray(parsed.highlights)
    ? parsed.highlights
        .filter((h) => typeof h === 'string' && h.trim().length > 0)
        .map((h) => h.trim().slice(0, 130))
        .slice(0, 3)
    : fallback.highlights;

  return {
    notificationType,
    language: lang,
    title,
    body,
    speechText,
    languagePrompt,
    deliveryPrompt,
    priority,
    highlights: highlights.length > 0 ? highlights : fallback.highlights,
  };
}

async function generateStructuredNotification(kind, verifiedPayload, rawLanguage = 'en') {
  const lang = normalizeLanguage(rawLanguage);
  const langInfo = SUPPORTED_LANGUAGES[lang];
  const client = getGenAIClient();

  if (!client) {
    return {
      ...buildFallbackNotification(kind, verifiedPayload, lang),
      speechLocale: langInfo.speechLocale,
      source: 'deterministic_fallback',
      model: GEMINI_MODEL,
      generatedAt: new Date().toISOString(),
    };
  }

  try {
    const prompt = JSON.stringify({
      task: kind,
      targetLanguage: lang,
      targetLanguageName: langInfo.label,
      verifiedData: verifiedPayload,
    });

    const response = await client.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: NOTIFICATION_RESPONSE_SCHEMA,
        temperature: 0.1,
      },
    });

    const rawText = response?.text;
    if (!rawText) {
      throw new Error('Empty Gemini response text');
    }

    const parsed = JSON.parse(rawText);
    const sanitized = sanitizeNotificationOutput(parsed, kind, verifiedPayload, lang);

    return {
      ...sanitized,
      speechLocale: langInfo.speechLocale,
      source: 'gemini',
      model: GEMINI_MODEL,
      generatedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.warn(`[Gemini Notification Fallback (${kind}/${lang})]:`, error?.message || error);
    return {
      ...buildFallbackNotification(kind, verifiedPayload, lang),
      speechLocale: langInfo.speechLocale,
      source: 'deterministic_fallback',
      model: GEMINI_MODEL,
      generatedAt: new Date().toISOString(),
    };
  }
}

function buildArrivalSnapshot(stopId, approachingBuses, nowMs = Date.now()) {
  return {
    stopId: String(stopId || ''),
    notifiedAtMs: nowMs,
    buses: (approachingBuses || []).map((b) => ({
      busId: String(b.busId),
      busNumber: String(b.busNumber),
      etaMinutes: Number(b.etaMinutes),
      distanceMeters: Number(b.distanceMeters),
      speedKmh: Number(b.speedKmh),
      predictedArrivalTime: String(b.predictedArrivalTime),
    })),
  };
}

function evaluateStopArrivalChange(
  previousSnapshot,
  stopId,
  nextArrivals,
  nowMs = Date.now(),
  cooldownMs = DEFAULT_STOP_UPDATE_COOLDOWN_MS
) {
  if (!previousSnapshot || previousSnapshot.stopId !== String(stopId || '')) {
    return { shouldNotify: true, reason: 'initial_stop_selection' };
  }

  const elapsedMs = nowMs - Number(previousSnapshot.notifiedAtMs || 0);
  const prevBuses = Array.isArray(previousSnapshot.buses) ? previousSnapshot.buses : [];
  const currBuses = Array.isArray(nextArrivals) ? nextArrivals : [];

  const prevIds = prevBuses.map((b) => b.busId).join('|');
  const currIds = currBuses.map((b) => b.busId).join('|');

  if (prevIds !== currIds) {
    if (elapsedMs >= 5000) {
      return { shouldNotify: true, reason: 'approaching_bus_order_or_roster_changed' };
    }
    return { shouldNotify: false, reason: 'roster_change_within_short_debounce' };
  }

  if (currBuses.length === 0) {
    return { shouldNotify: false, reason: 'still_no_approaching_buses' };
  }

  if (elapsedMs < cooldownMs) {
    const prevLead = prevBuses[0];
    const currLead = currBuses[0];
    if (prevLead && currLead && prevLead.etaMinutes > 2 && currLead.etaMinutes <= 2 && elapsedMs >= 8000) {
      return { shouldNotify: true, reason: 'lead_bus_arriving_soon' };
    }
    return { shouldNotify: false, reason: 'cooldown_active' };
  }

  for (let i = 0; i < currBuses.length; i++) {
    const prev = prevBuses[i];
    const curr = currBuses[i];
    if (!prev) {
      return { shouldNotify: true, reason: 'bus_added' };
    }

    const etaDiff = Math.abs(Number(curr.etaMinutes) - Number(prev.etaMinutes));
    const distDiff = Math.abs(Number(curr.distanceMeters) - Number(prev.distanceMeters));
    const speedDiff = Math.abs(Number(curr.speedKmh) - Number(prev.speedKmh));

    if (etaDiff >= 2) {
      return { shouldNotify: true, reason: 'eta_changed_meaningfully' };
    }
    if (etaDiff >= 1 && (distDiff >= 250 || speedDiff >= 10)) {
      return { shouldNotify: true, reason: 'eta_and_telemetry_changed' };
    }
    if (curr.predictedArrivalTime !== prev.predictedArrivalTime && etaDiff >= 1) {
      return { shouldNotify: true, reason: 'arrival_clock_time_shifted' };
    }
  }

  return { shouldNotify: false, reason: 'no_meaningful_change' };
}

function emitPredictiveNotificationEvent(eventPayload) {
  notificationEmitter.emit('predictive-notification', eventPayload);
}

function emitBusLocationUpdatedEvent(busDoc) {
  notificationEmitter.emit('bus-location-updated', {
    busId: String(busDoc._id || busDoc.gpsDeviceId || ''),
    busNumber: busDoc.busNumber,
    routeId: busDoc.routeId ? String(busDoc.routeId) : null,
    coordinates: busDoc.currentLocation?.coordinates || null,
    speed: busDoc.speed,
    lastUpdated: busDoc.lastUpdated,
  });
}

module.exports = {
  GEMINI_MODEL,
  DEFAULT_STOP_UPDATE_COOLDOWN_MS,
  SUPPORTED_LANGUAGES,
  NOTIFICATION_RESPONSE_SCHEMA,
  notificationEmitter,
  normalizeLanguage,
  generateStructuredNotification,
  buildFallbackNotification,
  buildArrivalSnapshot,
  evaluateStopArrivalChange,
  emitPredictiveNotificationEvent,
  emitBusLocationUpdatedEvent,
};
