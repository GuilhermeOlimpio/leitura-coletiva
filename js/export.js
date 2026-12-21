// Exporta o PDF com os grifos e comentários como anotações de PDF de verdade
// (abrem no Acrobat, Preview, Zotero, navegador...).

import { CORES } from "./annotations.js";

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function data(iso) {
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function dataPdf(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

function textoDaNota(a, nomeTag) {
  const partes = [];
  if (a.nota) partes.push(a.nota);
  const tags = (a.tags || []).map((t) => nomeTag(t.tag_id)).filter(Boolean);
  if (tags.length) partes.push("Tags: " + tags.map((t) => "#" + t).join(" "));
  if (a.respostas?.length) {
    partes.push("Respostas:\n" + a.respostas.map((r) => `— ${r.autor_nome} (${data(r.criado_em)}): ${r.texto}`).join("\n"));
  }
  partes.push(`[${a.autor_nome}, ${data(a.criado_em)}]`);
  return partes.join("\n\n");
}

export async function exportarPdf({ bytes, anotacoes, nomeTag, titulo }) {
  const PDFLib = await import("../vendor/pdf-lib/pdf-lib.esm.min.js");
  const { PDFDocument, PDFName, PDFHexString, PDFString, PDFNumber } = PDFLib;
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const ctx = doc.context;
  const paginas = doc.getPages();

  for (const a of anotacoes) {
    const page = paginas[a.pagina - 1];
    if (!page || !a.retangulos?.length) continue;
    const caixa = page.getCropBox();
    const rot = page.getRotation().angle % 360;
    // posições salvas são frações da página como aparece na tela (já girada)
    const toPdf = (fx, fy) => {
      const W = caixa.width, H = caixa.height;
      switch (rot) {
        case 90: return [caixa.x + fy * W, caixa.y + fx * H];
        case 180: return [caixa.x + (1 - fx) * W, caixa.y + fy * H];
        case 270: return [caixa.x + (1 - fy) * W, caixa.y + (1 - fx) * H];
        default: return [caixa.x + fx * W, caixa.y + (1 - fy) * H];
      }
    };
    const quads = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const retPdf = [];
    for (const r of a.retangulos) {
      const cantos = [toPdf(r.x, r.y), toPdf(r.x + r.w, r.y), toPdf(r.x, r.y + r.h), toPdf(r.x + r.w, r.y + r.h)];
      // ordem pedida pela especificação: sup-esq, sup-dir, inf-esq, inf-dir
      for (const [x, y] of cantos) { quads.push(x, y); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      const xs = cantos.map((c) => c[0]), ys = cantos.map((c) => c[1]);
      retPdf.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    }
    const cor = rgb((CORES.find((c) => c.id === a.cor) || CORES[0]).hex);
    const sublinhado = a.estilo === "sublinhado";

    // aparência desenhada (para leitores que não geram a própria)
    const f = (n) => n.toFixed(2);
    let conteudo = `q /GS0 gs ${cor.map(f).join(" ")} rg\n`;
    for (const [ax, ay, bx, by] of retPdf) {
      if (sublinhado) conteudo += `${f(ax)} ${f(ay)} ${f(bx - ax)} ${f(Math.max(0.8, (by - ay) * 0.07))} re f\n`;
      else conteudo += `${f(ax)} ${f(ay)} ${f(bx - ax)} ${f(by - ay)} re f\n`;
    }
    conteudo += "Q";
    const gs = ctx.obj({ Type: "ExtGState", BM: "Multiply", ca: sublinhado ? 1 : 0.55, CA: 1 });
    const ap = ctx.stream(conteudo, {
      Type: "XObject", Subtype: "Form", BBox: [x0, y0, x1, y1],
      Resources: { ExtGState: { GS0: gs } },
    });
    const apRef = ctx.register(ap);

    const annot = ctx.obj({
      Type: "Annot",
      Subtype: sublinhado ? "Underline" : "Highlight",
      Rect: [x0, y0, x1, y1],
      QuadPoints: quads,
      C: cor,
      CA: sublinhado ? 1 : 0.55,
      F: 4,
      AP: { N: apRef },
    });
    annot.set(PDFName.of("T"), PDFHexString.fromText(a.autor_nome || ""));
    annot.set(PDFName.of("Contents"), PDFHexString.fromText(textoDaNota(a, nomeTag)));
    annot.set(PDFName.of("NM"), PDFString.of(String(a.id)));
    annot.set(PDFName.of("M"), PDFString.of(dataPdf(a.editado_em || a.criado_em)));
    annot.set(PDFName.of("CreationDate"), PDFString.of(dataPdf(a.criado_em)));
    annot.set(PDFName.of("Subj"), PDFHexString.fromText(sublinhado ? "Sublinhado" : "Grifo"));
    const ref = ctx.register(annot);
    page.node.addAnnot(ref);
    void PDFNumber;
  }

  const saida = await doc.save({ useObjectStreams: false });
  const blob = new Blob([saida], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${(titulo || "leitura").replace(/[\\/:*?"<>|]+/g, "-")} (anotado).pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return saida.length;
}
