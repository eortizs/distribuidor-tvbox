/**
 * Plantilla HTML del TICKET DE COMPRA del negocio ESMERALDA, renderizada en el
 * servidor para capturarla como IMAGEN JPEG con Chrome headless. Es la MISMA
 * pieza de diseño que `assets/ticket-esmeralda.html` (fuente visual única),
 * adaptada para captura:
 *
 * - Sin JavaScript: los datos del PEDIDO se inyectan aquí (HTML-escapeados).
 *   El asset los pinta en el cliente desde `TICKET_DATA`; aquí se llenan los
 *   `data-field` y la tabla de productos en el render.
 * - Alto DINÁMICO: el ticket crece con los renglones de la comanda, así que la
 *   captura mide el documento (ver `medirDocumento` en chrome-print.ts) en vez
 *   de un marco fijo. Las decoraciones de las esquinas pasan de `fixed` a
 *   `absolute` para anclarse al fondo del DOCUMENTO, no del viewport.
 * - Logo incrustado (SVG inline del asset): sin dependencias de archivos.
 *
 * Montserrat se carga por link de Google Fonts; Chrome la descarga al
 * renderizar. Si la red falla, degrada a la fuente del sistema sin romper.
 *
 * Copy de marca: el alcance de este template es el negocio esmeralda, así que
 * los textos fijos del asset (nombre, subtítulo, tagline, tienda y lema) se
 * conservan tal cual y solo se alimenta lo que corresponde al PEDIDO: folio,
 * fecha, hora, renglones, totales, método de pago y estado.
 */

/** Slug del tenant que usa este template (el resto conserva el de FlujoTV). */
export const TICKET_ESMERALDA_SLUG = "esmeralda"

/** Ancho de la captura en px CSS: tarjeta de 500 + 14 px de aire por lado. */
export const TICKET_ESMERALDA_ANCHO_PX = 528

/** Copy de marca del asset (no cambia con el pedido). */
export const TICKET_ESMERALDA_COPY = {
  negocioNombre: "Esmeralda",
  negocioSubtitulo: "Miscelánea",
  negocioTagline: "TODO\nLO QUE\nNECESITAS",
  titulo: "Ticket de compra",
  subtitulo: "Gracias por tu preferencia",
  tiendaNombre: "Miscelánea Esmeralda",
  tiendaLema: "Tu barrio, siempre contigo",
  gracias: "¡Gracias por tu compra!",
  lemaPie: "Esmeralda, siempre cerca de ti",
  notaPie: "Este es un comprobante digital",
} as const

/** SVG del logo del asset, incrustado para que el template sea autónomo. */
const LOGO_SVG = `<svg viewBox="294 222 436 416" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="esm-g0" gradientUnits="userSpaceOnUse" x1="150.26" y1="436.66" x2="191.67" y2="556.99"><stop offset="0.0000" stop-color="#03b14c"/><stop offset="0.5000" stop-color="#029b45"/><stop offset="1.0000" stop-color="#018a3e"/></linearGradient><radialGradient id="esm-g1" gradientUnits="userSpaceOnUse" cx="291.15" cy="603.8" r="183.81"><stop offset="0.5217" stop-color="#05bc51"/><stop offset="0.7568" stop-color="#05bc51"/><stop offset="0.8205" stop-color="#02a449"/><stop offset="1.0000" stop-color="#029b45"/></radialGradient><radialGradient id="esm-g2" gradientUnits="userSpaceOnUse" cx="731.59" cy="601.07" r="180.92"><stop offset="0.5136" stop-color="#05bc51"/><stop offset="0.7540" stop-color="#05bc51"/><stop offset="0.8182" stop-color="#02a449"/><stop offset="1.0000" stop-color="#02a449"/></radialGradient></defs><path fill="#05bc51" d="M 512.000 325.000 Q 512.657 323.769 512.231 323.466 L 511.187 231.125 Q 511.115 224.753 509.500 226.500 L 455.418 375.326 Q 453.129 381.626 455.406 387.415 Q 488.799 472.315 507.525 523.371 Q 510.995 532.832 512.882 540.618 C 513.622 540.080 513.901 537.387 514.250 536.250 Q 512.904 538.100 512.891 523.375 L 512.819 441.370 L 512.750 439.750 L 506.565 387.672 C 497.447 385.120 463.588 381.768 473.306 380.507 C 484.224 379.089 495.523 376.133 506.412 374.260 L 512.000 325.000 Z"/><path fill="#028038" d="M 509.500 226.500 Q 511.115 224.753 511.187 231.125 L 512.231 323.466 Q 512.657 323.769 512.000 325.000 Q 512.440 325.017 513.053 329.874 L 518.658 374.327 L 555.507 380.819 L 518.595 387.654 L 512.750 439.750 L 512.819 441.370 L 512.891 523.375 Q 512.904 538.100 514.250 536.250 Q 539.778 461.096 570.759 381.385 L 511.125 221.731 Q 510.413 224.291 509.500 226.500 Z"/><path fill="#000000" d="M 848.077 741.311 C 859.361 716.391 850.309 685.341 821.659 677.894 Q 812.314 675.466 773.273 676.193 L 773.303 765.411 C 800.343 764.875 834.211 771.931 848.077 741.311 Z M 811.879 695.498 C 836.484 699.894 836.338 740.097 812.329 744.673 Q 808.383 745.425 794.715 745.167 L 794.861 695.138 Q 807.367 694.692 811.879 695.498 Z"/><path fill="#05bc51" d="M 441.000 484.000 Q 435.771 478.182 425.420 463.770 Q 392.327 417.691 385.119 408.991 Q 382.367 405.668 356.695 368.340 C 352.387 362.075 366.797 359.337 368.750 359.000 L 329.222 329.675 Q 328.347 329.026 334.406 351.158 L 361.897 451.580 Q 404.079 483.507 476.659 535.475 Q 485.549 541.841 486.750 542.500 Q 486.572 541.314 473.316 525.032 Q 447.423 493.230 441.172 484.493 L 441.000 484.000 Z"/><path fill="#000000" d="M 310.692 717.675 C 302.930 703.810 293.966 690.823 285.894 677.238 Q 284.812 675.418 262.927 676.410 L 262.887 765.253 Q 281.124 765.443 284.156 765.271 L 284.303 711.408 L 310.755 755.469 Q 313.696 753.915 319.477 743.093 Q 323.100 736.311 338.646 711.263 L 338.686 765.327 Q 356.911 765.481 360.206 765.253 L 360.155 676.224 Q 352.478 675.940 337.861 676.159 Q 335.338 679.790 321.278 702.612 Q 312.168 717.398 310.692 717.675 Z"/><path fill="#05bc51" d="M 539.250 542.000 Q 544.185 538.771 590.524 504.668 L 662.260 451.875 L 677.888 395.021 Q 695.271 331.780 695.627 330.752 Q 696.813 327.327 692.000 331.750 Q 693.919 331.974 684.076 345.707 L 629.873 421.496 Q 589.234 478.179 584.000 483.750 C 570.488 503.301 551.999 523.077 539.250 542.000 Z"/><path fill="#000000" d="M 557.763 704.129 C 555.683 666.416 512.235 677.974 487.398 676.116 L 487.473 765.326 L 508.906 765.338 L 509.072 735.567 L 517.088 735.480 L 535.844 765.380 L 559.826 765.304 L 538.848 732.380 Q 558.868 724.173 557.763 704.129 Z M 534.857 701.004 Q 540.827 720.982 508.914 717.498 L 508.870 693.935 C 516.832 694.502 531.783 690.717 534.857 701.004 Z"/><path fill="#000000" d="M 934.290 765.322 Q 943.208 765.759 958.821 765.403 L 921.177 676.103 Q 914.066 675.954 900.212 676.276 L 863.776 765.360 Q 876.860 765.688 886.919 765.368 C 888.904 759.295 891.509 753.523 893.778 747.579 L 927.195 747.638 Q 929.366 752.079 934.290 765.322 Z M 900.288 730.411 Q 900.700 727.711 910.772 702.207 L 921.367 730.384 Q 913.707 730.700 900.288 730.411 Z"/><path fill="#000000" d="M 646.409 765.370 Q 654.417 765.722 670.701 765.344 L 633.522 676.112 L 612.462 676.201 L 576.080 765.334 Q 592.618 765.664 598.910 765.423 C 600.890 759.427 603.716 753.697 605.786 747.707 L 639.252 747.672 Q 642.270 754.129 646.409 765.370 Z M 612.506 730.418 C 615.993 721.054 618.713 711.291 622.863 702.131 L 633.369 730.311 C 626.484 730.646 619.439 730.158 612.506 730.418 Z"/><path fill="#000000" d="M 390.804 676.207 L 390.812 765.291 L 458.874 765.274 C 458.578 758.447 458.889 751.567 458.625 744.741 L 412.217 744.636 Q 412.071 741.513 412.131 728.928 C 425.440 728.342 438.976 729.114 452.228 728.238 L 452.176 710.057 C 438.815 709.541 425.472 710.075 412.135 709.779 L 412.185 693.946 C 426.769 693.454 441.312 694.163 455.917 693.733 L 455.916 676.138 L 390.804 676.207 Z"/><path fill="#000000" d="M 134.527 728.570 Q 134.795 719.475 134.515 709.798 L 94.817 709.672 Q 94.537 701.355 94.702 693.766 C 109.207 693.348 123.917 694.144 138.495 693.633 C 138.337 687.772 138.622 681.916 138.357 676.060 L 73.331 676.142 L 73.459 765.161 L 141.176 765.218 Q 140.999 747.775 141.084 744.725 L 94.738 744.555 L 94.688 728.820 L 134.527 728.570 Z"/><path fill="#018f40" d="M 692.000 331.750 L 634.796 374.443 Q 594.766 404.318 586.675 409.711 L 585.750 412.250 Q 587.267 412.718 585.735 441.088 Q 583.856 475.891 584.000 483.750 Q 589.234 478.179 629.873 421.496 L 684.076 345.707 Q 693.919 331.974 692.000 331.750 Z"/><path fill="#000000" d="M 169.675 694.678 Q 163.436 719.341 197.612 727.976 Q 218.988 733.377 210.017 743.604 C 202.533 752.137 180.172 743.831 175.315 733.567 Q 163.164 747.802 163.306 747.940 Q 182.756 773.009 213.920 764.882 C 235.862 759.159 245.508 728.532 221.690 714.565 C 213.238 709.608 183.859 708.169 192.641 695.530 C 197.721 688.218 218.301 693.599 222.783 700.371 C 224.758 703.355 232.241 684.985 233.668 683.635 C 215.337 671.084 176.516 667.642 169.675 694.678 Z"/><path fill="url(#esm-g0)" d="M 439.000 413.000 Q 440.242 411.552 433.792 406.811 L 368.750 359.000 C 366.797 359.337 352.387 362.075 356.695 368.340 Q 382.367 405.668 385.119 408.991 Q 392.327 417.691 425.420 463.770 Q 435.771 478.182 441.000 484.000 Q 441.173 479.718 438.674 431.129 Q 437.691 411.999 439.000 413.000 Z"/><path fill="url(#esm-g2)" d="M 725.500 510.000 Q 727.780 508.344 730.306 506.723 L 625.869 506.656 C 599.095 524.826 572.336 543.451 544.500 560.000 Q 543.847 561.618 557.266 557.916 Q 594.100 547.754 599.501 546.688 L 600.500 546.750 L 697.950 516.718 Q 726.936 507.785 725.500 510.000 Z"/><path fill="url(#esm-g1)" d="M 479.500 559.250 C 451.826 542.739 425.080 524.763 398.383 506.701 L 293.854 506.741 Q 297.010 508.922 298.000 509.750 C 297.250 506.746 364.116 528.667 370.637 530.551 Q 418.989 544.516 424.000 546.250 Q 424.835 546.452 426.366 546.655 Q 479.666 561.950 479.500 559.250 Z"/><path fill="#000000" d="M 750.075 743.921 L 711.812 743.908 L 711.936 676.288 L 690.496 675.910 L 690.455 765.437 L 750.304 765.453 Q 750.486 753.935 750.075 743.921 Z"/><path fill="#018f40" d="M 298.000 509.750 Q 349.713 552.367 372.383 570.268 Q 375.190 569.914 376.250 570.000 Q 375.700 568.472 394.912 560.027 Q 422.417 547.937 424.000 546.250 Q 418.989 544.516 370.637 530.551 C 364.116 528.667 297.250 506.746 298.000 509.750 Z"/><path fill="#018f40" d="M 648.000 570.250 L 650.760 570.397 C 675.810 550.027 701.309 530.852 725.500 510.000 Q 726.936 507.785 697.950 516.718 L 600.500 546.750 Q 647.599 568.408 648.000 570.250 Z"/><path fill="#016c30" d="M 584.000 483.750 Q 583.856 475.891 585.735 441.088 Q 587.267 412.718 585.750 412.250 L 534.843 544.239 Q 533.862 546.782 539.250 542.000 C 551.999 523.077 570.488 503.301 584.000 483.750 Z"/><path fill="#016c30" d="M 486.750 542.500 Q 491.416 546.865 490.169 543.787 C 473.051 501.541 457.036 456.423 439.000 413.000 Q 437.691 411.999 438.674 431.129 Q 441.173 479.718 441.000 484.000 L 441.172 484.493 Q 447.423 493.230 473.316 525.032 Q 486.572 541.314 486.750 542.500 Z"/><path fill="#05bc51" d="M 494.750 577.750 Q 438.445 587.341 437.139 589.001 L 398.425 638.229 Q 400.303 637.954 403.500 637.000 Q 402.135 634.914 440.354 612.213 Q 494.872 579.830 494.750 577.750 Z"/><path fill="#05bc51" d="M 527.250 579.250 Q 530.444 579.363 597.482 620.901 Q 622.004 636.095 623.250 635.250 L 586.343 588.088 L 525.412 577.292 C 526.116 577.940 526.668 578.507 527.250 579.250 Z"/><path fill="#fafcfb" d="M 512.750 439.750 L 518.595 387.654 L 555.507 380.819 L 518.658 374.327 L 513.053 329.874 Q 512.440 325.017 512.000 325.000 L 506.412 374.260 C 495.523 376.133 484.224 379.089 473.306 380.507 C 463.588 381.768 497.447 385.120 506.565 387.672 L 512.750 439.750 Z"/><path fill="#018f40" d="M 403.500 637.000 L 468.767 618.719 L 498.797 576.727 Q 496.110 577.858 494.750 577.750 Q 494.872 579.830 440.354 612.213 Q 402.135 634.914 403.500 637.000 Z"/><path fill="#018f40" d="M 623.250 635.250 Q 622.004 636.095 597.482 620.901 Q 530.444 579.363 527.250 579.250 C 536.026 592.307 546.181 605.649 555.445 618.545 Q 595.436 630.469 625.697 638.290 Q 625.526 637.994 623.250 635.250 Z"/><path fill="#02672e" d="M 479.500 559.250 Q 479.666 561.950 426.366 546.655 Q 424.835 546.452 424.000 546.250 Q 422.417 547.937 394.912 560.027 Q 375.700 568.472 376.250 570.000 L 467.628 563.319 Q 481.872 562.278 485.182 562.195 Q 481.028 560.263 479.500 559.250 Z"/><path fill="#016c30" d="M 600.500 546.750 L 599.501 546.688 Q 594.100 547.754 557.266 557.916 Q 543.847 561.618 544.500 560.000 Q 542.746 561.395 539.769 562.240 L 648.000 570.250 Q 647.599 568.408 600.500 546.750 Z"/></svg>`

/** Hoja de estilos del asset (verbatim) + ajustes de captura. */
const ESTILOS = `:root{
    --verde:#0B7D48;        /* verde de acentos: iconos, TOTAL, estado */
    --verde-barra:#0E8A4F;
    --tinta:#0C1D19;        /* casi negro con matiz frío (wordmark, títulos, valores) */
    --texto:#2A3437;        /* nombres de producto */
    --gris:#84898F;         /* etiquetas pequeñas y subtítulos */
    --gris-claro:#9AA0A6;
    --panel:#F3F6F6;        /* paneles de totales y pago */
    --tabla-head:#E9F3EF;   /* encabezado de la tabla de productos */
    --borde:#E7EAEC;
    --borde-suave:#EEF0F1;
    --fondo:#F1F4F3;
    --decor-1:#DCEBE2; --decor-2:#E9F3ED;
    --warn-fg:#B47D10;
    --bad-fg:#D24A45;
  }
  *{box-sizing:border-box;margin:0;padding:0}
  body{
    font-family:'Montserrat',system-ui,-apple-system,sans-serif;
    background:var(--fondo);color:var(--tinta);
    display:flex;justify-content:center;align-items:flex-start;
    padding:32px 14px 56px;min-height:100vh;position:relative;
    -webkit-font-smoothing:antialiased;
  }
  /* Decoración geométrica pálida en las esquinas inferiores */
  .decor{position:fixed;inset:0;pointer-events:none;z-index:0}
  .decor svg{position:absolute;bottom:0;width:min(520px,70vw);height:auto;opacity:.55}
  .decor .izq{left:-60px}
  .decor .der{right:-60px;transform:scaleX(-1)}

  .ticket{
    position:relative;z-index:1;
    width:100%;max-width:500px;background:#fff;border-radius:26px;overflow:hidden;
    box-shadow:0 24px 60px -28px rgba(12,29,25,.25),0 2px 10px rgba(12,29,25,.05);
    padding:30px 26px 26px;
  }

  /* ===== Cabecera ===== */
  .cabecera{position:relative;text-align:center}
  .tagline{
    position:absolute;top:2px;right:0;max-width:110px;text-align:right;
    font-size:10.5px;font-weight:600;letter-spacing:2.6px;line-height:1.75;
    color:var(--tinta);text-transform:uppercase;white-space:pre-line;
  }
  .tagline::after{
    content:"";display:block;margin:7px 0 0 auto;width:34px;height:3px;
    border-radius:2px;background:var(--verde-barra);
  }
  .logo{display:flex;justify-content:center;margin:6px 0 10px}
  .logo svg{width:130px;height:auto;display:block}
  .negocio{
    font-size:41px;font-weight:900;letter-spacing:.5px;line-height:1.05;
    color:var(--tinta);text-transform:uppercase;
  }
  .negocio-sub{
    margin-top:7px;display:flex;align-items:center;justify-content:center;gap:12px;
  }
  .negocio-sub .linea{width:42px;height:1.5px;background:#D9DDDF}
  .negocio-sub .texto{
    font-size:12.5px;font-weight:600;letter-spacing:6.5px;margin-right:-6.5px;
    color:#4A5558;text-transform:uppercase;white-space:nowrap;
  }

  /* ===== Título del ticket ===== */
  .titulo-bloque{margin-top:24px;text-align:center}
  .titulo{font-size:34px;font-weight:800;letter-spacing:.2px;line-height:1.15;text-transform:uppercase}
  .titulo::after{
    content:"";display:block;margin:9px auto 0;width:64px;height:4px;
    border-radius:2px;background:var(--verde-barra);
  }
  .titulo-sub{
    margin-top:11px;font-size:12px;font-weight:600;letter-spacing:2.5px;
    color:var(--gris);text-transform:uppercase;
  }
  .separador{border:none;border-top:1px solid var(--borde);margin:20px 0 18px}

  /* ===== Rejillas de datos (fecha/hora, folio/tienda, pago/estado) ===== */
  .grid{display:flex;align-items:stretch;gap:14px;text-align:left}
  .grid + .grid{margin-top:18px}
  .grid .celda{display:flex;align-items:center;gap:12px;min-width:0;flex:1}
  .grid .celda:first-of-type{flex:1.25}
  .grid .divisor{width:1px;background:var(--borde);flex:none}
  .icono{flex:none;color:var(--verde);display:flex}
  .icono svg{width:26px;height:26px}
  .etiqueta-mini{
    font-size:10px;font-weight:600;letter-spacing:1.8px;
    color:var(--gris);text-transform:uppercase;line-height:1.3;
  }
  .valor{font-size:14.5px;font-weight:700;margin-top:2px;line-height:1.3;color:var(--tinta)}
  .valor.lema{font-size:11.5px;font-weight:500;color:var(--gris);margin-top:1px;letter-spacing:.2px}

  .pago{
    margin-top:20px;background:var(--panel);border-radius:16px;
    display:flex;align-items:stretch;gap:12px;padding:15px 16px;text-align:left;
  }
  .pago .celda{display:flex;align-items:center;gap:12px;min-width:0;flex:1}
  .pago .divisor{width:1px;background:#DDE2E2;flex:none}
  .valor-estado{transition:none}
  .estado-ok   .valor-estado{color:var(--verde)}
  .estado-warn .valor-estado{color:var(--warn-fg)}
  .estado-bad  .valor-estado{color:var(--bad-fg)}
  .estado-ok   .icono-estado{color:var(--verde)}
  .estado-warn .icono-estado{color:var(--warn-fg)}
  .estado-bad  .icono-estado{color:var(--bad-fg)}

  /* ===== Tabla de productos (solo texto) ===== */
  .tabla{margin-top:20px}
  .tabla table{width:100%;border-collapse:separate;border-spacing:0;table-layout:auto}
  .tabla thead th{
    background:var(--tabla-head);border-radius:10px;
    font-size:10px;font-weight:700;letter-spacing:1.4px;color:var(--tinta);
    text-transform:uppercase;padding:11px 4px;text-align:right;white-space:nowrap;
  }
  .tabla thead th:nth-child(3){width:104px}
  .tabla thead th:nth-child(4){width:88px}
  .tabla thead th:first-child{border-top-left-radius:10px;border-bottom-left-radius:10px;text-align:center;width:46px}
  .tabla thead th:nth-child(2){text-align:left;border-radius:0}
  .tabla thead th:nth-child(3){border-radius:0}
  .tabla thead th:last-child{border-top-right-radius:10px;border-bottom-right-radius:10px}
  .tabla tbody td{
    padding:15px 4px;border-bottom:1px solid var(--borde-suave);
    font-size:14px;text-align:right;color:var(--texto);vertical-align:middle;
  }
  .tabla tbody tr:last-child td{border-bottom:none}
  .tabla tbody td:first-child{text-align:center;font-weight:700;color:var(--tinta);width:44px}
  .tabla tbody td:nth-child(2){text-align:left;line-height:1.4;padding-left:8px;padding-right:12px}
  .tabla tbody td.vacio{text-align:center;color:var(--gris);font-size:13.5px;padding:18px 10px}

  /* ===== Totales ===== */
  .totales{
    margin-top:18px;background:var(--panel);border-radius:16px;
    padding:16px 18px;
  }
  .totales .bloque{width:78%;margin-left:auto}
  .totales .fila{display:flex;justify-content:space-between;align-items:baseline;padding:4px 0}
  .totales .etiqueta{
    font-size:11px;font-weight:600;letter-spacing:1.8px;color:var(--gris);text-transform:uppercase;
  }
  .totales .cantidad{font-size:15px;font-weight:600;color:var(--tinta)}
  .totales hr{border:none;border-top:1px solid #DFE4E3;margin:9px 0}
  .totales .fila-total{padding-top:2px}
  .totales .etiqueta-total{font-size:15px;font-weight:800;letter-spacing:1.2px;color:var(--tinta);text-transform:uppercase}
  .totales .monto-total{font-size:25px;font-weight:800;color:var(--verde);letter-spacing:-.3px}
  .totales .fila-puntos{padding-top:2px}
  .totales .monto-puntos{font-size:16px;font-weight:800;color:var(--verde)}

  /* ===== Pie ===== */
  .pie{margin-top:24px;text-align:center}
  .pie .gracias{
    font-size:16px;font-weight:800;letter-spacing:1.6px;color:var(--tinta);text-transform:uppercase;
  }
  .pie .lema{
    margin-top:8px;font-size:11.5px;font-weight:600;letter-spacing:2.4px;
    color:var(--gris);text-transform:uppercase;
  }
  .pie .adorno{margin:16px auto 0;display:flex;flex-direction:column;align-items:center;gap:6px}
  .pie .adorno .corta{width:44px;height:3px;border-radius:2px;background:var(--verde-barra)}
  .pie .adorno .larga{width:118px;height:2px;border-radius:2px;background:#DDE1E1}
  .pie .nota{margin-top:18px;font-size:9.5px;font-weight:600;letter-spacing:1.6px;color:var(--gris-claro);text-transform:uppercase}
  .pie .nota + .nota{margin-top:5px;letter-spacing:1.2px}

  @media print{
    body{background:#fff;padding:0}
    .decor{display:none}
    .ticket{box-shadow:none;border-radius:0;max-width:none}
  }
  /* Ajustes de captura (render de servidor): el marco se mide sobre el
     documento completo y las decoraciones se anclan a SU fondo, no al del
     viewport (con position:fixed quedarían fuera del clip en tickets altos).
     min-height:0 hace que la imagen abrace la tarjeta sin banda vacía y
     overflow:hidden recorta las decoraciones que sobresalen del documento
     (right:-60px): sin eso inflan el scrollWidth y el marco medido saldría
     más ancho que la tarjeta. */
  body{min-height:0}
  .decor{position:absolute;overflow:hidden}
`

export interface TicketEsmeraldaItem {
  /** Cantidad ya formateada (sin ceros decimales sobrantes). */
  cantidad: string
  nombre: string
  precioUnitario: number
  subtotal: number
}

export interface TicketEsmeraldaDatos {
  negocioNombre: string
  negocioSubtitulo: string
  negocioTagline: string
  titulo: string
  subtitulo: string
  /** «28 de noviembre de 2026». */
  fechaLarga: string
  /** «28/11/2026» (pie). */
  fechaCorta: string
  /** «10:14». */
  hora: string
  folio: string
  tiendaNombre: string
  tiendaLema: string
  items: TicketEsmeraldaItem[]
  subtotal: number
  /** null = sin desglose de impuestos: la fila de IVA no se imprime. */
  iva: { porcentaje: number; monto: number } | null
  total: number
  moneda: string
  metodoPago: string
  estado: string
  gracias: string
  lemaPie: string
  notaPie: string
  /**
   * Puntos ganados con esta compra (Recompensas). null/0 = la fila NO se
   * imprime (el programa no abonó nada o está apagado).
   */
  puntosGanados?: number | null
}

function esc(valor: string | number): string {
  return String(valor)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** Dinero con el formato del asset: $1,234.50. */
export function dineroTicketEsmeralda(valor: number): string {
  const seguro = Number.isFinite(valor) ? valor : 0
  return `$${seguro.toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

/** Color del panel de pago según la palabra clave del estado (regla del asset). */
function claseDeEstado(estado: string): "ok" | "warn" | "bad" {
  const e = estado.toLowerCase()
  if (/(pag|liquid|aplic|confirm|complet)/.test(e)) return "ok"
  if (/(pend|proces|espera|verific|revision)/.test(e)) return "warn"
  if (/(cancel|rechaz|fall|vencid|devol)/.test(e)) return "bad"
  return "ok"
}

function filasDeProductos(items: TicketEsmeraldaItem[]): string {
  if (items.length === 0) {
    return `<tr><td class="vacio" colspan="4">(sin productos)</td></tr>`
  }
  return items
    .map(
      (item) =>
        `<tr><td>${esc(item.cantidad)}</td><td>${esc(item.nombre)}</td><td>${esc(
          dineroTicketEsmeralda(item.precioUnitario)
        )}</td><td>${esc(dineroTicketEsmeralda(item.subtotal))}</td></tr>`
    )
    .join("")
}

export function renderTicketEsmeraldaHtml(d: TicketEsmeraldaDatos): string {
  const sufijo = d.moneda.trim() ? ` ${esc(d.moneda.trim())}` : ""
  const filaIva = d.iva
    ? `<div class="fila">
        <span class="etiqueta">IVA (${esc(d.iva.porcentaje)}%)</span>
        <span class="cantidad">${esc(dineroTicketEsmeralda(d.iva.monto))}</span>
      </div>`
    : ""
  // Puntos ganados (Recompensas): solo con abono > 0. El alto es dinámico,
  // así que la fila puede crecer sin tocar el marco.
  const puntos = Number.isFinite(d.puntosGanados)
    ? Math.trunc(Number(d.puntosGanados))
    : 0
  const filaPuntos =
    puntos > 0
      ? `<hr>
      <div class="fila fila-puntos">
        <span class="etiqueta-total">Puntos ganados</span>
        <span class="monto-puntos">+${esc(puntos.toLocaleString("es-MX"))}</span>
      </div>`
      : ""
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Ticket ${esc(d.folio)} · ${esc(d.negocioNombre)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<style>
${ESTILOS}
</style>
</head>
<body>

<div class="decor" aria-hidden="true">
  <svg class="izq" viewBox="0 0 400 300" fill="none">
    <path d="M-40 300 L120 150 L190 300 Z" fill="var(--decor-1)"/>
    <path d="M40 300 L200 90 L260 300 Z" fill="var(--decor-2)"/>
    <path d="M150 300 L300 190 L360 300 Z" fill="var(--decor-1)" opacity=".7"/>
  </svg>
  <svg class="der" viewBox="0 0 400 300" fill="none">
    <path d="M-40 300 L120 150 L190 300 Z" fill="var(--decor-1)"/>
    <path d="M40 300 L200 90 L260 300 Z" fill="var(--decor-2)"/>
    <path d="M150 300 L300 190 L360 300 Z" fill="var(--decor-1)" opacity=".7"/>
  </svg>
</div>

<main class="ticket">

  <header class="cabecera">
    <p class="tagline">${esc(d.negocioTagline)}</p>
    <div class="logo" role="img" aria-label="Logotipo">${LOGO_SVG}</div>
    <h1 class="negocio">${esc(d.negocioNombre)}</h1>
    <div class="negocio-sub">
      <span class="linea" aria-hidden="true"></span>
      <span class="texto">${esc(d.negocioSubtitulo)}</span>
      <span class="linea" aria-hidden="true"></span>
    </div>
  </header>

  <section class="titulo-bloque">
    <h2 class="titulo">${esc(d.titulo)}</h2>
    <p class="titulo-sub">${esc(d.subtitulo)}</p>
  </section>

  <hr class="separador">

  <section class="grid">
    <div class="celda">
      <span class="icono" aria-hidden="true">
        <svg viewBox="0 0 24 24"><rect x="3" y="4.6" width="18" height="16.4" rx="3" fill="currentColor"/><rect x="6.9" y="2.2" width="2.6" height="4.6" rx="1.3" fill="currentColor"/><rect x="14.5" y="2.2" width="2.6" height="4.6" rx="1.3" fill="currentColor"/><rect x="3" y="8.6" width="18" height="1.5" fill="#fff"/><circle cx="8" cy="13.2" r="1.25" fill="#fff"/><circle cx="12" cy="13.2" r="1.25" fill="#fff"/><circle cx="16" cy="13.2" r="1.25" fill="#fff"/><circle cx="8" cy="17" r="1.25" fill="#fff"/><circle cx="12" cy="17" r="1.25" fill="#fff"/><circle cx="16" cy="17" r="1.25" fill="#fff"/></svg>
      </span>
      <div>
        <div class="etiqueta-mini">Fecha</div>
        <div class="valor">${esc(d.fechaLarga)}</div>
      </div>
    </div>
    <div class="divisor" aria-hidden="true"></div>
    <div class="celda">
      <span class="icono" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.2"/><path d="M12 7.2v4.8l3.1 2"/></svg>
      </span>
      <div>
        <div class="etiqueta-mini">Hora</div>
        <div class="valor">${esc(d.hora)}</div>
      </div>
    </div>
  </section>

  <section class="grid">
    <div class="celda">
      <span class="icono" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path fill="currentColor" d="M6.9 2.6h10.2a1.6 1.6 0 0 1 1.6 1.6v17.2l-2.5-1.7-2.4 1.7-2.4-1.7-2.4 1.7-2.4-1.7-2.5 1.7V4.2a1.6 1.6 0 0 1 1.6-1.6z"/><rect x="9" y="7" width="6" height="1.7" rx=".85" fill="#fff"/><rect x="8" y="10.6" width="8" height="1.7" rx=".85" fill="#fff"/><rect x="8" y="14.2" width="5.4" height="1.7" rx=".85" fill="#fff"/></svg>
      </span>
      <div>
        <div class="etiqueta-mini">Folio</div>
        <div class="valor">${esc(d.folio)}</div>
      </div>
    </div>
    <div class="divisor" aria-hidden="true"></div>
    <div class="celda">
      <span class="icono" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.4 10v8.4a1.4 1.4 0 0 0 1.4 1.4h12.4a1.4 1.4 0 0 0 1.4-1.4V10"/><path d="M3.7 5.9 5 3.9h14l1.3 2 1 2.9a2.15 2.15 0 0 1-2.1 2.5c-.95 0-1.8-.55-2.15-1.4a2.2 2.2 0 0 1-2.15 1.4c-.95 0-1.8-.55-2.15-1.4a2.2 2.2 0 0 1-2.15 1.4c-.95 0-1.8-.55-2.15-1.4a2.2 2.2 0 0 1-2.15 1.4A2.15 2.15 0 0 1 2.7 8.8z"/><path d="M9.6 19.8v-4.6a1 1 0 0 1 1-1h2.8a1 1 0 0 1 1 1v4.6"/></svg>
      </span>
      <div>
        <div class="etiqueta-mini">Tienda</div>
        <div class="valor">${esc(d.tiendaNombre)}</div>
        <div class="valor lema">${esc(d.tiendaLema)}</div>
      </div>
    </div>
  </section>

  <section class="tabla">
    <table>
      <thead>
        <tr>
          <th scope="col">Cant.</th>
          <th scope="col">Producto</th>
          <th scope="col">Precio&nbsp;unit.</th>
          <th scope="col">Subtotal</th>
        </tr>
      </thead>
      <tbody>${filasDeProductos(d.items)}</tbody>
    </table>
  </section>

  <section class="totales">
    <div class="bloque">
      <div class="fila">
        <span class="etiqueta">Subtotal</span>
        <span class="cantidad">${esc(dineroTicketEsmeralda(d.subtotal))}</span>
      </div>
      ${filaIva}
      <hr>
      <div class="fila fila-total">
        <span class="etiqueta-total">Total</span>
        <span class="monto-total">${esc(dineroTicketEsmeralda(d.total))}${sufijo}</span>
      </div>
      ${filaPuntos}
    </div>
  </section>

  <section class="pago estado-${claseDeEstado(d.estado)}">
    <div class="celda">
      <span class="icono" aria-hidden="true">
        <svg viewBox="0 0 24 24"><rect x="2.4" y="4.8" width="19.2" height="14.4" rx="3" fill="currentColor"/><rect x="2.4" y="8.5" width="19.2" height="2.7" fill="#fff"/></svg>
      </span>
      <div>
        <div class="etiqueta-mini">Método de pago</div>
        <div class="valor">${esc(d.metodoPago)}</div>
      </div>
    </div>
    <div class="divisor" aria-hidden="true"></div>
    <div class="celda">
      <span class="icono icono-estado" aria-hidden="true">
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7.4 12.5l3.1 3.1 6.1-6.6" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </span>
      <div>
        <div class="etiqueta-mini">Estado</div>
        <div class="valor valor-estado">${esc(d.estado)}</div>
      </div>
    </div>
  </section>

  <footer class="pie">
    <p class="gracias">${esc(d.gracias)}</p>
    <p class="lema">${esc(d.lemaPie)}</p>
    <div class="adorno" aria-hidden="true">
      <span class="corta"></span>
      <span class="larga"></span>
    </div>
    <p class="nota">${esc(d.notaPie)}</p>
    <p class="nota">Folio ${esc(d.folio)}&nbsp;&nbsp;|&nbsp;&nbsp;${esc(d.fechaCorta)}&nbsp;&nbsp;${esc(d.hora)}</p>
  </footer>

</main>

</body>
</html>
`
}
