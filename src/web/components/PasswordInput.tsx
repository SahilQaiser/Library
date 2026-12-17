import { useState, type InputHTMLAttributes } from "react";

/** A password box with a Show / Hide button, so a typo on a phone keyboard can be checked. */
export default function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={shown ? "text" : "password"} className={`input !pr-16 ${props.className ?? ""}`} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <button type="button" onClick={() => setShown((v) => !v)} aria-pressed={shown} aria-label={shown ? "Hide password" : "Show password"}
        className="absolute right-1 top-1/2 -translate-y-1/2 rounded px-2.5 py-1.5 text-sm text-link hover:bg-sunken">{shown ? "Hide" : "Show"}</button>
    </div>
  );
}
