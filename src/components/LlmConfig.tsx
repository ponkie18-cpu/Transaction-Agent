import React, { useState } from 'react';
import { KeyRound, ShieldCheck, Trash2 } from 'lucide-react';

export type LlmMode = 'OFFLINE_FALLBACK' | 'BYOK';
export type LlmProvider = 'GEMINI' | 'OPENAI_COMPATIBLE' | 'CUSTOM';

export interface ByokLlmConfig {
  mode: LlmMode;
  provider: LlmProvider;
  endpoint: string;
  model: string;
  apiKey: string;
}

export const DEFAULT_LLM_CONFIG: ByokLlmConfig = {
  mode: 'OFFLINE_FALLBACK',
  provider: 'GEMINI',
  endpoint: 'https://generativelanguage.googleapis.com/v1beta',
  model: 'gemini-2.5-flash',
  apiKey: '',
};

interface LlmConfigProps {
  value: ByokLlmConfig;
  onChange: (next: ByokLlmConfig) => void;
}

const PROVIDER_DEFAULTS: Record<LlmProvider, { endpoint: string; model: string }> = {
  GEMINI: {
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
  },
  OPENAI_COMPATIBLE: {
    endpoint: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  CUSTOM: {
    endpoint: '',
    model: '',
  },
};

/**
 * Optional BYOK LLM configuration panel.
 * Keys remain strictly in React memory (never persisted to localStorage, cookies,
 * repo files, or built bundles). Defaults to Deterministic / Offline Fallback.
 */
export default function LlmConfig({ value, onChange }: LlmConfigProps) {
  const [showKey, setShowKey] = useState<boolean>(false);

  const isByokActive = value.mode === 'BYOK' && Boolean(value.apiKey.trim());

  const handleModeChange = (mode: LlmMode) => {
    onChange({
      ...value,
      mode,
      apiKey: mode === 'OFFLINE_FALLBACK' ? '' : value.apiKey,
    });
  };

  const handleProviderChange = (provider: LlmProvider) => {
    const preset = PROVIDER_DEFAULTS[provider];
    onChange({
      ...value,
      provider,
      endpoint: preset.endpoint,
      model: preset.model,
    });
  };

  const handleClearKey = () => {
    onChange({
      ...DEFAULT_LLM_CONFIG,
    });
  };

  return (
    <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-sky-400 shrink-0" />
          <div>
            <h2 className="text-xs font-bold text-white uppercase tracking-wider">
              Optional BYOK LLM Configuration
            </h2>
            <p className="text-[11px] text-slate-400">
              In-memory only. Cleared on refresh and never saved to disk or bundled.
            </p>
          </div>
        </div>
        <span
          className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${
            isByokActive
              ? 'text-sky-300 bg-sky-500/10 border-sky-500/30'
              : 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30'
          }`}
        >
          {isByokActive ? 'BYOK Active' : 'Offline Fallback'}
        </span>
      </div>

      {/* Mode Switch */}
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => handleModeChange('OFFLINE_FALLBACK')}
          className={`py-2 px-3 rounded-xl text-[11px] font-semibold border transition-colors ${
            value.mode === 'OFFLINE_FALLBACK'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          Deterministic / Offline Fallback
        </button>
        <button
          onClick={() => handleModeChange('BYOK')}
          className={`py-2 px-3 rounded-xl text-[11px] font-semibold border transition-colors ${
            value.mode === 'BYOK'
              ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          Bring Your Own Key (BYOK)
        </button>
      </div>

      {value.mode === 'OFFLINE_FALLBACK' ? (
        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex items-start gap-2.5 text-[11px] text-slate-300">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            Running in <strong className="text-white">Deterministic / Offline Fallback</strong> mode.
            Pricing, offer version digests, settlement-boundary checks, POPIA redaction, and SHA-256
            audit verification execute locally with zero API keys and zero external LLM calls.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5 bg-slate-950 border border-slate-800 rounded-xl p-3">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">Provider</label>
              <select
                value={value.provider}
                onChange={(e) => handleProviderChange(e.target.value as LlmProvider)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] text-slate-100 focus:outline-none focus:border-sky-500/60"
              >
                <option value="GEMINI">Gemini</option>
                <option value="OPENAI_COMPATIBLE">OpenAI-compatible</option>
                <option value="CUSTOM">Custom Endpoint</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">Model</label>
              <input
                type="text"
                value={value.model}
                onChange={(e) => onChange({ ...value, model: e.target.value })}
                placeholder="e.g. gemini-2.5-flash"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-sky-500/60"
              />
            </div>
          </div>

          <div>
            <label className="text-[10px] text-slate-400 block mb-1">Endpoint URL</label>
            <input
              type="url"
              value={value.endpoint}
              onChange={(e) => onChange({ ...value, endpoint: e.target.value })}
              placeholder="https://..."
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-sky-500/60"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[10px] text-slate-400">API Key (in memory only)</label>
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                className="text-[10px] font-mono text-sky-400 hover:text-sky-300"
              >
                {showKey ? 'Hide' : 'Show'}
              </button>
            </div>
            <input
              type={showKey ? 'text' : 'password'}
              value={value.apiKey}
              onChange={(e) => onChange({ ...value, apiKey: e.target.value })}
              autoComplete="off"
              placeholder="Paste key for this session only..."
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-sky-500/60"
            />
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[10px] text-slate-500">
              Trust math & settlement checks always remain deterministic.
            </span>
            <button
              type="button"
              onClick={handleClearKey}
              className="text-[10px] font-mono text-rose-300 hover:text-rose-200 flex items-center gap-1 shrink-0"
            >
              <Trash2 className="w-3 h-3" /> Clear Key
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
