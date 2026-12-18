import { useId } from "react";

export function BrandMark() {
  const gradient = useId();
  return (
    <svg
      className="brand-mark"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={gradient}
          x1="6"
          y1="22"
          x2="26"
          y2="10"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#286edc" />
          <stop offset="0.38" stopColor="#4c54d9" />
          <stop offset="0.72" stopColor="#f0608c" />
          <stop offset="1" stopColor="#e9a01c" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="31" height="31" rx="9" fill="#0d0f17" />
      <path
        d="M7.5 22.5 12.4 10l3.6 8.2L19.6 10l4.9 12.5"
        stroke={`url(#${gradient})`}
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
