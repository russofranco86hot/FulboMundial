"use client";

import React from "react";

/** Selecciona todo el contenido al tocar el campo: lo que se escribe reemplaza al 0. */
export function selectOnFocus(e: React.FocusEvent<HTMLInputElement>) {
  const el = e.currentTarget;
  // En Android/iOS la selección inmediata a veces se pierde: se repite en el próximo tick.
  el.select();
  setTimeout(() => el.select(), 0);
}

/**
 * Campo de goles del marcador. Arranca en 0, al tocarlo queda seleccionado (escribir reemplaza),
 * permite quedar vacío mientras se escribe y al salir vuelve a 0 si quedó vacío.
 */
export function ScoreInput({
  name,
  value,
  onChange,
  className,
}: {
  name: string;
  value: number;
  onChange: (n: number) => void;
  className?: string;
}) {
  const [text, setText] = React.useState(String(value));
  React.useEffect(() => {
    setText((t) => (t === "" && value === 0 ? t : String(value)));
  }, [value]);
  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      name={name}
      aria-label={name === "scoreA" ? "Goles del primer equipo" : "Goles del segundo equipo"}
      value={text}
      onFocus={selectOnFocus}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 2);
        setText(digits);
        onChange(digits === "" ? 0 : Number(digits));
      }}
      onBlur={() => {
        if (text === "") setText("0");
      }}
      className={className}
    />
  );
}
