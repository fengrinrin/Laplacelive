const paths = {
 sweep:'M14 10l6-7M8 11l2.7-2.5a2 2 0 0 1 2.6 0l3.5 3a2 2 0 0 1 .4 2.6L15.5 17M8 11l7.5 6-1.6 4H3l3.2-4.5L8 11ZM8 21l2-3m8 3h3M3 6h4M5 4v4',
 volume:'M11 4 5.5 9H2v6h3.5l5.5 5z M15 8c2.5 2 2.5 6 0 8 M18 4.5c5 4 5 11 0 15',
 muted:'M11 4 5.5 9H2v6h3.5l5.5 5z M16 9l6 6m0-6-6 6',
 swap:'M3 7h17l-4-4 M21 17H4l4 4', pin:'M9 3h9l-2 3v5l3 4H5l3-4V6L6 3zM12 15v7',
 expand:'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5',shrink:'M9 4v5H4m11-5v5h5m-5 11v-5h5m-11 5v-5H4',
 refresh:'M20 11a8 8 0 1 0-2 7M20 4v7h-7',external:'M14 3h7v7M21 3 10 14M9 5H4v15h15v-5',
 close:'M6 6l12 12M18 6 6 18',more:'M5 12h.2M12 12h.2m6.8 0h.2',
 lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',unlock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8-1M12 14v3',
 chat:'M10 18l-5 3v-5A7 7 0 0 1 3 11C3 6 7 3.5 12 3.5s9 2.5 9 7.5-4 7-11 7zM8.5 10h.2m3.1 0h.2m3.1 0h.2',
 play:'M6 3.5v17l14-8.5z',star:'m12 2 3 6.5 7 1-5 5 1 7-6-3.4-6 3.4 1-7-5-5 7-1z',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2', edit:'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4',
 trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7', plus:'M5 12h14M12 5v14',
 copy:'M9 9h12v12H9z M5 15H3V3h12v2', up:'m6 14 6-6 6 6',down:'m6 10 6 6 6-6',
 stop:'M5 5h14v14H5z',check:'m4 12 5 5 11-11',bell:'M4 17h16l-2-4v-3a6 6 0 0 0-12 0v3z M10 20q2 2 4 0',
 save:'M4 3h12l5 5v13H3V3zM8 3v6h8V3M8 21v-7h8v7',
 grip:'M9 6h.2M15 6h.2M9 12h.2M15 12h.2M9 18h.2M15 18h.2',
 grid:'M5 3h3q2 0 2 2v3q0 2-2 2H5q-2 0-2-2V5q0-2 2-2zM14 10Q13 3 21 3Q21 11 14 10ZM5 14h3q2 0 2 2v3q0 2-2 2H5q-2 0-2-2v-3q0-2 2-2zM16 14h3q2 0 2 2v3q0 2-2 2h-3q-2 0-2-2v-3q0-2 2-2z',
 sidebar:'M6 4h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V7q0-3 3-3zM9 4v16',
 sliders:'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
 settings:'M8 5C9 5 9 2 12 2S15 5 16 5C22 5 22 9 20 12C22 15 22 19 16 19C15 19 15 22 12 22S9 19 8 19C2 19 2 15 4 12C2 9 2 5 8 5ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
 user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
 minimize:'M5 12h14',maximize:'M5 5h14v14H5z', search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
 wave:'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4', undo:'M9 5 3 11l6 6M3 11h11q7 0 7 7',
 chart:'M2 12h5l3-9 4 18 3-9h5', arrow:'M4 12h15m-6-6 6 6-6 6',
 layers:'M12 12C7 12 3 9 2 5Q10 4 12 12Q14 4 22 5C21 9 17 12 12 12ZM2.5 12l9.5 4.5 9.5-4.5M2.5 16.5 12 21l9.5-4.5',
 eye:'M2 12q10-15 20 0-10 15-20 0zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 magnet:'M4 4v10a8 8 0 0 0 16 0V4h-5v10a3 3 0 0 1-6 0V4z M4 9h5m6 0h5',
 screen:'M6 6h12q3 0 3 3v8q0 3-3 3H6q-3 0-3-3V9q0-3 3-3zM8.5 2.5 12 6l3.5-3.5M10.5 10.5l4 2.5-4 2.5z',menu:'M4 6h16M4 12h16M4 18h16',
 signal:'M4 18v-3m5 3v-7m5 7V7m5 11V3',link:'m9 15 6-6m-5 0 4-4a4 4 0 0 1 6 6l-4 4m-8-6-4 4a4 4 0 0 0 6 6l4-4',
 headphones:'M3 16v-4a9 9 0 0 1 18 0v4M3 13h4v7H5a2 2 0 0 1-2-2zM21 13h-4v7h2a2 2 0 0 0 2-2z',
 film:'M3 4h18v16H3z M7 4v16m10-16v16M3 9h4m-4 6h4M17 9h4m-4 6h4',
 list:'M9 6h12M9 12h12M9 18h12M4 6h.3M4 12h.3M4 18h.3',

 // Florist set. Open strokes keep the silhouettes distinct at toolbar scale.
 lily:'M12 15Q5 17 2 5Q6 5 9 8Q10 4 12 2Q15 5 15 8Q18 5 22 5Q19 17 12 15ZM9 10l3 5 3-5M12 15v7Q14 17 20 17Q18 22 12 22',
 leaf:'M5 18C-1 7 11 7 21 2C22 15 18 22 5 18ZM2 22 15 9M10 14V9m0 5h5',
 moon:'M21 14A9.3 9.3 0 1 1 10 3C7 10 14 17 21 14ZM17 2.5Q17 6.5 20.5 7Q17 7.5 17 11Q16.5 7.5 13.5 7Q16.5 6.5 17 2.5Z',
 sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
 heart:'M12 21C10 19 2 14 2 9A5.3 5.3 0 0 1 12 6.5A5.3 5.3 0 0 1 22 9C22 14 14 19 12 21ZM12 21Q10.5 13 21.5 11M12 21Q13 15 5 14.5',
 flower:'M12 6C14-1 22 3 18 9C25 8 23 17 16 15C21 22 12 25 12 18C12 25 3 22 8 15C1 17-1 8 6 9C2 3 10-1 12 6ZM14.5 11.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
 paw:'M12 11C15 11 21 17 18.5 20Q17 22 12 20Q7 22 5.5 20C3 17 9 11 12 11ZM4 8a1.7 2.3-20 1 1-.1 0M9 3a1.7 2.4-10 1 1-.1 0M15 3a1.7 2.4 10 1 1-.1 0M20 8a1.7 2.3 20 1 1-.1 0',
 bouquet:'M9 8Q7 6 8 2L12 4L16 2Q17 6 15 8M3 7Q11 9 14 21H10Q14 9 21 7Q20 14 12 16Q4 14 3 7ZM8 16h8',
 tea:'M3 10H18V13Q18 20 10.5 20Q3 20 3 13ZM18 11Q22 10 22 13Q22 16 18 16M10 8Q9 3 5 3Q5 7 10 8Q11 2 16 2Q15 7 10 8Z'
};
export function icon(name, size=16) {
  return '<svg class="ico ico-'+name+'" aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(['grip','more'].includes(name)?3.4:1.75)+'" stroke-linecap="round" stroke-linejoin="round"><path d="'+(paths[name]||paths.grid)+'"/></svg>';
}
export function hydrate(root=document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon,Number(el.dataset.size)||16));
    if (el.title && !el.textContent.trim()) el.setAttribute('aria-label', el.title);
    el.removeAttribute('data-icon');
  }
}
