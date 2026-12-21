// Sample Office and OpenDocument files built in memory (lot 5B tests): a small ZIP
// writer (stored or deflate, CRC-32) and the minimal XML of each format.
const enc = new TextEncoder();
let CRC = null;
function crc32(b) {
  if (!CRC) {
    CRC = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
async function deflate(b) {
  const r = new Blob([b]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(r).arrayBuffer());
}

// files: { name: string | Uint8Array }. opts: { store, encryptFlag, zip64, lieSize: { name: n } }.
export async function makeZip(files, opts = {}) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const comp = opts.store ? data : await deflate(data);
    const nameB = enc.encode(name);
    const usize = opts.lieSize?.[name] ?? data.length;
    const flags = opts.encryptFlag ? 1 : 0;
    const method = opts.store ? 0 : 8;
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, flags, true); lh.setUint16(8, method, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, comp.length, true); lh.setUint32(22, usize, true); lh.setUint16(26, nameB.length, true);
    locals.push(new Uint8Array(lh.buffer), nameB, comp);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, flags, true); ch.setUint16(10, method, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, comp.length, true); ch.setUint32(24, usize, true); ch.setUint16(28, nameB.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), nameB);
    offset += 30 + nameB.length + comp.length;
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const extra = [];
  if (opts.zip64) {
    const loc = new DataView(new ArrayBuffer(20));
    loc.setUint32(0, 0x07064b50, true);
    extra.push(new Uint8Array(loc.buffer));
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  const count = Object.keys(files).length;
  end.setUint16(8, count, true); end.setUint16(10, count, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const parts = [...locals, ...central, ...extra, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of parts) { out.set(b, at); at += b.length; }
  return out;
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
export const docx = () => makeZip({
  '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
  'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Rapport annuel</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">Chiffre d&apos;affaires : </w:t></w:r><w:r><w:t>12 M€</w:t></w:r></w:p>
<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>TEXTE-CACHE-DOCX</w:t></w:r></w:p>
<w:p><w:del w:id="1"><w:r><w:delText>SUPPRESSION-SUIVIE</w:delText></w:r></w:del><w:ins><w:r><w:t>Ajout accepté</w:t></w:r></w:ins></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Produit</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Prix</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>Lampe</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>25</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
</w:body></w:document>`,
  'word/comments.xml': `<w:comments ${W}><w:comment><w:p><w:r><w:t>COMMENTAIRE-DOCX</w:t></w:r></w:p></w:comment></w:comments>`,
});

export const xlsx = () => makeZip({
  'xl/workbook.xml': `<workbook xmlns:r="r"><workbookPr date1904="1"/><sheets>
<sheet name="Ventes" sheetId="1" r:id="rId1"/><sheet name="Secret" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>Produit</t></si><si><t>Date</t></si><si><r><t>Chaise </t></r><r><t>bleue</t></r><rPh><t>PHONETIQUE</t></rPh></si><si><t>Titre fusionné</t></si></sst>',
  'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml': `<worksheet><cols><col min="3" max="3" hidden="1"/></cols><sheetData>
<row r="1"><c r="A1" t="s"><v>3</v></c></row>
<row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="C2" t="inlineStr"><is><t>COLONNE-CACHEE</t></is></c></row>
<row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3" s="1"><v>0</v></c></row>
<row r="4" hidden="1"><c r="A4" t="inlineStr"><is><t>LIGNE-CACHEE</t></is></c></row>
<row r="5"><c r="A5" t="b"><v>1</v></c><c r="B5"><v>3.5</v></c></row>
</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>`,
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>FEUILLE-CACHEE</t></is></c></row></sheetData></worksheet>',
});

export const pptx = () => makeZip({
  'ppt/presentation.xml': '<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId4"/></p:sldIdLst></p:presentation>',
  'ppt/_rels/presentation.xml.rels': '<Relationships><Relationship Id="rId2" Target="slides/slide1.xml"/><Relationship Id="rId3" Target="slides/slide2.xml"/><Relationship Id="rId4" Target="slides/slide3.xml"/></Relationships>',
  'ppt/slides/slide1.xml': '<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><a:p><a:r><a:t>Lancement</a:t></a:r></a:p><a:p><a:r><a:t>Objectif : </a:t></a:r><a:r><a:t>10 000 clients</a:t></a:r></a:p></p:cSld></p:sld>',
  'ppt/slides/slide2.xml': '<p:sld xmlns:p="p" xmlns:a="a" show="0"><a:p><a:r><a:t>DIAPO-CACHEE</a:t></a:r></a:p></p:sld>',
  'ppt/slides/slide3.xml': '<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>Merci</a:t></a:r></a:p></p:sld>',
  'ppt/notesSlides/notesSlide1.xml': '<p:notes xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>NOTES-ORATEUR</a:t></a:r></a:p></p:notes>',
});

const ODF = 'xmlns:office="o" xmlns:text="t" xmlns:table="tb" xmlns:style="s"';
export const odt = () => makeZip({
  mimetype: 'application/vnd.oasis.opendocument.text',
  'content.xml': `<office:document-content ${ODF}><office:body><office:text>
<text:h text:outline-level="2">Compte rendu</text:h>
<text:p>Décision :<text:s/>valider le budget</text:p>
<text:p><office:annotation><text:p>COMMENTAIRE-ODT</text:p></office:annotation>Suite</text:p>
<text:tracked-changes><text:changed-region><text:deletion><text:p>SUPPRESSION-ODT</text:p></text:deletion></text:changed-region></text:tracked-changes>
<text:list><text:list-item><text:p>Point A</text:p></text:list-item></text:list>
<table:table><table:table-row><table:table-cell><text:p>Nom</text:p></table:table-cell><table:table-cell><text:p>Rôle</text:p></table:table-cell></table:table-row></table:table>
</office:text></office:body></office:document-content>`,
});

export const ods = () => makeZip({
  mimetype: 'application/vnd.oasis.opendocument.spreadsheet',
  'content.xml': `<office:document-content ${ODF}><office:automatic-styles>
<style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style></office:automatic-styles>
<office:body><office:spreadsheet>
<table:table table:name="Budget"><table:table-column/><table:table-column table:visibility="collapse"/><table:table-column/>
<table:table-row><table:table-cell office:value-type="string"><text:p>Poste</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>COL-CACHEE-ODS</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Montant</text:p></table:table-cell></table:table-row>
<table:table-row><table:table-cell office:value-type="string"><text:p>Loyer</text:p></table:table-cell><table:table-cell/><table:table-cell office:value-type="float" office:value="1200"><text:p>1 200,00</text:p></table:table-cell></table:table-row>
<table:table-row table:visibility="collapse"><table:table-cell office:value-type="string"><text:p>LIGNE-CACHEE-ODS</text:p></table:table-cell></table:table-row>
<table:table-row><table:table-cell office:value-type="date" office:date-value="2026-12-14"><text:p>14/12/2026</text:p></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="1048000"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>
</table:table>
<table:table table:name="Cachee" table:style-name="ta2"><table:table-row><table:table-cell office:value-type="string"><text:p>FEUILLE-CACHEE-ODS</text:p></table:table-cell></table:table-row></table:table>
</office:spreadsheet></office:body></office:document-content>`,
});
