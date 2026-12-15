<script lang="ts">
  // A single panorama drawn at the window's aspect ratio. The two banks use
  // deterministic groups of trees, so they don't move when the reader resizes.
  const wave = (i: number) => Math.sin(i * 97.28) * 0.5 + 0.5;
  const birds = [
    { x: 488, y: 84, k: 0.66 },
    { x: 525, y: 69, k: 1 },
    { x: 558, y: 80, k: 0.44 },
  ];
</script>

<svg
  class="landscape"
  viewBox="0 0 900 264"
  preserveAspectRatio="xMidYMid slice"
  aria-hidden="true"
>
  <defs>
    <linearGradient id="sky" x1="0" x2="0.2" y1="0" y2="1">
      <stop stop-color="#e7f0e9" /><stop offset=".48" stop-color="#fff1cf" /><stop
        offset="1"
        stop-color="#ffde9e"
      />
    </linearGradient>
    <linearGradient id="water" x1="0" x2=".1" y1="0" y2="1">
      <stop stop-color="#f6e9bd" /><stop offset="1" stop-color="#80b8aa" />
    </linearGradient>
    <linearGradient id="mist"
      ><stop stop-color="#f8f5e9" /><stop
        offset=".32"
        stop-color="#f8f5e9"
        stop-opacity=".92"
      /><stop offset=".64" stop-color="#f8f5e9" stop-opacity="0" /></linearGradient
    >
    <linearGradient id="ridge" x1="0" x2="0" y1="0" y2="1">
      <stop stop-color="#518d84" /><stop offset="1" stop-color="#8fbc9e" />
    </linearGradient>
    <path
      id="pine"
      d="M0 0 -1 21 -4 24 -2 23 -5 30 -9 35 -3 33 -9 42 -14 45 -9 46 -14 52 -18 55 -10 54 -6 51 -12 60 -17 64 -20 68 -12 66 -8 64 -15 72 -24 77 -13 76 -8 74 -19 85 -24 87 -20 89 -9 87 -2 83 -2 100 2 100 2 85 14 90 24 90 18 84 20 84 10 77 7 72 16 76 23 76 14 70 7 60 16 65 20 65 13 58 10 52 18 56 12 48 7 45 12 44 6 37 4 32 9 36 7 30 3 26 5 25 2 18Z"
    />
    <path id="gull" d="M-14 0 Q-5 -3 0 4 Q7 -4 17 -3 Q7 -2 0 7 Q-6 0 -14 0" />
    <filter id="grain"
      ><feTurbulence
        type="fractalNoise"
        baseFrequency=".7"
        numOctaves="3"
        stitchTiles="stitch"
      /></filter
    >
  </defs>
  <rect width="900" height="264" fill="url(#sky)" />
  <circle cx="655" cy="95" r="54" fill="#f5a85d" />
  <circle cx="655" cy="95" r="61" stroke="#f7b76c" fill="none" opacity=".6" />
  <path
    fill="#fffae9"
    opacity=".78"
    d="M378 53h66l19-4 40 1 21 6H374zm248 30 46-4 40 2 27 4H620zm81-45 58-5 58 3 22 4H703zM465 105h53l32-8 49 6 20 5H460z"
  />
  <path
    fill="#d7d2ae"
    d="M0 102 190 78 255 93 320 87 408 133 450 125 489 114 540 124 600 95 650 124 688 114 716 107 745 102 789 77 848 75 900 56V200H0Z"
  />
  <path
    fill="#acc2a8"
    d="M0 96 185 97 246 135 324 142 387 107 472 142 516 135 554 120 591 144 615 146 666 105 694 122 712 112 738 119 769 112 808 79 819 87 866 63 900 67V200H0Z"
  />
  <path
    fill="url(#ridge)"
    d="M265 179 328 159 378 143 418 149 450 143 492 155 529 151 576 166 605 158 626 153 692 130 735 111 759 101 791 111 821 94 871 86 900 79V204H270Z"
  />
  <path fill="#679c86" d="M86 186Q204 117 324 146T510 173L578 187H0Z" />
  <path fill="#35776d" d="M900 77Q837 85 803 118T721 153Q627 172 585 188H900Z" />
  {#each Array(82).keys() as i (i)}
    <use
      href="#pine"
      transform="translate({648 + i * 3.3} {173 - i * 0.68 - 47 * wave(i + 2)}) scale({0.12 +
        wave(i + 2) * 0.52})"
      fill="#35776d"
    />
  {/each}
  <rect y="184" width="900" height="80" fill="url(#water)" />
  <path
    fill="#6ba599"
    opacity=".66"
    d="M900 185H572l68 7 53 1-20 5 108 5-64 9 103 6 80 18ZM0 185h491l-98 7 59 11-145 18 28 9-108 18H0Z"
  />
  <path fill="#fbefc5" d="m609 185 74 0 33 4-56 1 19 3-53 2 36 2-20 2 20 5-54-2 26-5-43-5 41-3Z" />
  {#each Array(56).keys() as i (i)}
    <path
      stroke={i % 3 === 0 ? "#467e79" : "#fff8d9"}
      opacity={i % 3 === 0 ? 0.37 : 0.78}
      stroke-width={i % 5 === 0 ? 1.7 : 0.8}
      stroke-linecap="round"
      d="M{346 + wave(i) * 499} {188 + wave(i * 1.7) * 76}h{wave(i * 1.4) * 44 + 4}"
    />
  {/each}
  <g fill="#205d55">
    <path d="M900 139Q840 156 786 177L734 186 696 186 685 189 737 189 706 194H900Z" />
    {#each Array(40).keys() as i (i)}
      <use
        href="#pine"
        transform="translate({743 + i * 4} {190 - i * 0.5 - 50 * wave(i)}) scale({0.1 +
          wave(i) * 0.55})"
      />
    {/each}
  </g>
  <path
    fill="#154940"
    d="M900 202 872 188 842 205 802 209 762 226 713 238 686 246 660 254 600 264H900Z"
  />
  {#each Array(19).keys() as i (i)}
    <use
      href="#pine"
      transform="translate({777 + i * 7} {235 -
        i * 2 -
        (0.42 + 0.85 * wave(i + 10) + i * 0.02) * 100}) scale({0.42 +
        0.85 * wave(i + 10) +
        i * 0.02})"
      fill={i % 2 ? "#164c44" : "#0d403b"}
    />
  {/each}
  <path fill="#113e3b" d="M900 211 852 222 842 230 815 229 760 253 694 264H900Z" />
  <g fill="#143f39">
    <path d="M540 220Q565 224 587 219L581 226 551 226Z" />
    <path d="m562 220 2-9 4-1 3 5 3 5-4 1-3-6-1 6Z" />
    <circle cx="566" cy="208" r="2.7" />
    <path d="M555 213 583 232" stroke="#143f39" stroke-width="1.2" />
    <path d="M547 229h34l-3 1h-22zm4 4h23l-3 1h-18z" opacity=".42" />
  </g>
  {#each birds as bird (bird.x)}
    <use href="#gull" fill="#386158" transform="translate({bird.x} {bird.y}) scale({bird.k})" />
  {/each}
  <rect width="900" height="264" fill="url(#mist)" />
  <rect
    width="900"
    height="264"
    filter="url(#grain)"
    opacity=".13"
    style="mix-blend-mode:multiply"
  />
</svg>
