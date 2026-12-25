export function Genie({ size = 110 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size * 0.85}
      viewBox="0 0 130 110"
      aria-hidden="true"
    >
      <path fill="#ffdfbc" d="M12 76Q0 72 3 61Q8 52 20 60L43 74Q20 85 11 76Z" />
      <path
        fill="#ff672e"
        d="M73 12Q68 22 81 26C107 33 111 60 100 78Q91 96 63 96Q31 95 15 72Q6 60 2 65Q5 55 17 60L28 65C21 48 33 31 46 26Q55 24 56 15Q58 1 76 4L91 9Q77 8 73 12Z"
      />
      <path
        fill="#ff8853"
        d="M66 9Q55 22 69 27Q50 25 43 34Q49 29 54 24Q59 21 59 16Q59 11 66 9Z"
      />
      <path
        fill="#fff8e9"
        d="M38 56C38 29 93 27 98 54C102 82 82 86 66 85Q36 83 38 56"
      />
      <g fill="#392012">
        <ellipse cx="56" cy="57" rx="3.6" ry="5.8" />
        <ellipse cx="82" cy="57" rx="3.6" ry="5.8" />
      </g>
      <path
        d="M62 68q7 9 14 0"
        fill="none"
        stroke="#392012"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      <g fill="#ffb588">
        <ellipse cx="49" cy="67" rx="5" ry="2.8" />
        <ellipse cx="89" cy="67" rx="5" ry="2.8" />
      </g>
      <path
        d="M111 19Q112 30 123 31Q112 32 111 44Q109 32 99 31Q109 30 111 19M23 19Q24 26 31 27Q24 28 23 35Q22 28 15 27Q22 26 23 19"
        fill="#ffae1b"
      />
      <circle cx="116" cy="72" r="3" fill="#ff8b55" />
      <ellipse cx="63" cy="105" rx="29" ry="3" fill="#f2dbc9" />
    </svg>
  );
}
export function Basket() {
  return (
    <svg width="154" viewBox="0 0 170 135" aria-hidden="true">
      <ellipse cx="85" cy="122" rx="55" ry="5" fill="#f5ede2" />
      <g
        stroke="#c47649"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M53 62Q53 19 76 19Q101 17 102 63" fill="none" />
        <path d="M58 74L42 41C34 26 45 18 55 29L80 67" fill="#ffd18e" />
        <path d="M45 45l9 -8m-4 18 11-8" />
        <path
          d="M76 67Q64 43 82 46Q85 32 100 43Q110 32 114 47L99 70"
          fill="#c7d597"
          stroke="#899558"
        />
        <path d="M103 66L118 21C124 8 141 17 135 33L116 76Z" fill="#f9b273" />
        <path d="M118 26l9 6M115 37l8 6M110 49l8 6" />
        <path d="M34 60h101l-9 50q-1 8-9 8H54q-9 0-10-8Z" fill="#ffe5c5" />
        <rect x="29" y="57" width="111" height="13" rx="6" fill="#fff5de" />
        <path
          d="M62 60Q63 26 86 26Q109 26 110 60"
          fill="none"
          strokeWidth="4"
        />
        <path d="M57 85l2 18m53-18-2 18" stroke="#e1ae83" strokeWidth="5" />
        <path
          d="M71 89v4m26-4v4m-18 5q5 7 11 0"
          fill="none"
          stroke="#915331"
          strokeWidth="3"
        />
      </g>
      <path
        fill="#fbb548"
        d="M25 29q1 9 10 10q-9 1-10 10q-1-9-10-10q9-1 10-10M149 78q1 6 7 7q-6 1-7 7q-1-6-7-7q6-1 7-7"
      />
    </svg>
  );
}
