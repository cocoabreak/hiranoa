<script lang="ts">
  let { size, shaded = false }: { size: number; shaded?: boolean } = $props();
  const gradient = $props.id();
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  aria-hidden="true"
  width={size}
  height={size}
  class="brand-mark pointer-events-none shrink-0"
  viewBox="0 0 256 256"
>
  {#if shaded}
    <defs
      ><linearGradient id={gradient} x1="0" x2=".7" y1="0" y2="1"
        ><stop stop-color="#236b65" /><stop offset="1" stop-color="#0c4144" /></linearGradient
      ></defs
    >
  {/if}
  <rect
    x="6"
    y="6"
    width="244"
    height="244"
    rx="63"
    fill={shaded ? `url(#${gradient})` : "#165650"}
  />
  <circle cx="159" cy="76" r="31" fill="#f4b462" />
  <path fill="#92d4bd" d="M40 65 Q97 72 126 127 Q86 110 40 118Z" />
  <path
    fill="#fffaf0"
    d="M40 133 Q95 123 125 150 Q154 108 216 102 L216 164 Q171 168 128 206 Q85 171 40 168Z"
  />
  <path
    d="M128 193 Q147 148 201 131"
    fill="none"
    stroke="#13635c"
    stroke-width="8"
    stroke-linecap="round"
  />
</svg>
