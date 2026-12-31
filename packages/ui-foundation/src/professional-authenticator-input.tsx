"use client";
import { useEffect, useRef, useState, type Ref } from "react";
export function ProfessionalAuthenticatorInput({
  availabilityEndpoint,
  disabled,
  value,
  onChange,
  inputRef,
  className
}: {
  availabilityEndpoint: string;
  disabled?: boolean;
  value?: string;
  onChange?: (value: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
}) {
  const [available, setAvailable] = useState(false),
    [backup, setBackup] = useState(false);
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    let active = true;
    fetch(availabilityEndpoint, { cache: "no-store" })
      .then(async (r) => {
        if (active && r.ok) setAvailable((await r.json()).enabled === true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [availabilityEndpoint]);
  function update(v: string) {
    if (ref.current) ref.current.value = v;
    onChange?.(v);
  }
  return (
    <>
      <label className={className ? "nh-field" : undefined}>
        <span className={className ? "nh-field__label" : undefined}>
          {backup ? "Backup code" : "Authenticator code"}
        </span>
        <input
          ref={(node) => {
            ref.current = node;
            if (typeof inputRef === "function") inputRef(node);
            else if (inputRef) inputRef.current = node;
          }}
          name="code"
          className={className}
          inputMode={backup ? "text" : "numeric"}
          autoComplete={backup ? "off" : "one-time-code"}
          autoCapitalize="none"
          spellCheck={false}
          pattern={backup ? "[a-f0-9]{32}" : "[0-9]{6}"}
          minLength={backup ? 32 : 6}
          maxLength={backup ? 32 : 6}
          value={value}
          onChange={(e) =>
            update(
              backup
                ? e.target.value.toLowerCase().replace(/[^a-f0-9]/g, "")
                : e.target.value.replace(/[^0-9]/g, "")
            )
          }
          disabled={disabled}
          required
        />
      </label>
      {available && (
        <button
          type="button"
          className="nh-button nh-button--secondary"
          disabled={disabled}
          onClick={() => {
            update("");
            setBackup(!backup);
            ref.current?.focus();
          }}
        >
          {backup ? "Use authenticator instead" : "Use a backup code"}
        </button>
      )}
    </>
  );
}
