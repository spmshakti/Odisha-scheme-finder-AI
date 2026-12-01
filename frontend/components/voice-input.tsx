"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { Button } from "./ui";

type Recognition = {
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};
type SpeechWindow = {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export function VoiceInput({ disabled, listening, onListeningChange, onTranscript }: {
  disabled: boolean;
  listening: boolean;
  onListeningChange: (listening: boolean) => void;
  onTranscript: (text: string) => void;
}) {
  const active = useRef<Recognition | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => () => {
    const recognition = active.current;
    active.current = null;
    if (recognition) {
      recognition.abort();
      onListeningChange(false);
    }
  }, [onListeningChange]);

  function toggle() {
    if (active.current) {
      const recognition = active.current;
      active.current = null;
      recognition.abort();
      onListeningChange(false);
      setMessage("Voice input stopped.");
      return;
    }

    const browser = window as unknown as SpeechWindow;
    const SpeechRecognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setMessage("Voice input is unavailable in this browser. You can type your question.");
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = "en-IN";
      recognition.onresult = ({ results }) => {
        if (active.current !== recognition) return;
        const transcript = Array.from(results, (result) => result[0]?.transcript ?? "").join(" ").trim();
        if (transcript) {
          onTranscript(transcript);
          setMessage("Voice input added. Review your question before sending it.");
        }
      };
      recognition.onerror = ({ error }) => {
        if (active.current !== recognition) return;
        setMessage(error === "not-allowed" || error === "service-not-allowed"
          ? "Microphone access was blocked. Allow access or type your question."
          : "Couldn’t capture speech. Try again or type your question.");
      };
      recognition.onend = () => {
        if (active.current !== recognition) return;
        active.current = null;
        onListeningChange(false);
        setMessage((current) => current || "No speech was captured. Try again or type your question.");
      };
      active.current = recognition;
      setMessage("");
      onListeningChange(true);
      recognition.start();
    } catch {
      active.current = null;
      onListeningChange(false);
      setMessage("Couldn’t start the microphone. You can type your question.");
    }
  }

  const Icon = listening ? Square : Mic;
  const label = listening ? "Cancel listening" : "Use microphone";
  return <div className="voice-input">
    <Button type="button" onClick={toggle} disabled={disabled && !listening} aria-label={label} title={label} aria-describedby="voice-hint">
      <Icon size={19} aria-hidden="true" />
    </Button>
    <p id="voice-hint" className="visually-hidden">English (India). Your browser may process audio online.</p>
    <p className="voice-message" role="status">{listening && !message ? "Listening… Speak your question." : message}</p>
  </div>;
}
