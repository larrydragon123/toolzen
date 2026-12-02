import {
  PDFArray, PDFBool, PDFDocument, PDFName, PDFNumber, PDFObjectCopier, PDFRawStream,
  drawObject, scale,
} from 'pdf-lib';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export type CompressionLevel = 'basic' | 'standard' | 'extreme';

const presets = {
  standard: { longestEdge: 2400, quality: 0.82 },
  extreme: { longestEdge: 1500, quality: 0.58 },
};
const name = PDFName.of;

function isPhoto(stream: PDFRawStream) {
  const dict = stream.dict;
  if (dict.lookup(name('Subtype')) !== name('Image') || stream.contents.length < 4096) return false;
  if (dict.lookup(name('ImageMask')) === PDFBool.True) return false;
  if (['Mask', 'SMask', 'SMaskInData', 'Alternates', 'F'].some(key => dict.has(name(key)))) return false;
  if (dict.lookup(name('BitsPerComponent'))?.toString() !== '8') return false;
  const filters = dict.lookup(name('Filter'));
  const last = filters instanceof PDFArray ? filters.lookup(filters.size() - 1) : filters;
  if (last !== name('DCTDecode') && last !== name('FlateDecode')) return false;
  // Named resource aliases depend on the page that paints the image.
  const space = dict.lookup(name('ColorSpace'));
  return space === name('DeviceRGB') || space === name('DeviceGray') || space === name('DeviceCMYK')
    || (space instanceof PDFArray && space.lookup(0) === name('ICCBased'));
}

// Decode just this XObject. The source pages, fonts, OCR and annotations never go
// through a canvas. PDF.js handles PDF filters, predictors and decode arrays.
async function compressImage(stream: PDFRawStream, level: keyof typeof presets,
  pdfjs: typeof import('pdfjs-dist'), worker: import('pdfjs-dist').PDFWorker) {
  const source = stream.dict;
  const width = source.lookup(name('Width'), PDFNumber).asNumber();
  const height = source.lookup(name('Height'), PDFNumber).asNumber();
  if (width < 1 || height < 1 || width * height > 32_000_000) return;
  const { longestEdge, quality } = presets[level];
  const ratio = Math.min(1, longestEdge / Math.max(width, height));
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  const sample = await PDFDocument.create();
  const copier = PDFObjectCopier.for(source.context, sample.context);
  const dict = sample.context.obj({ Type: 'XObject', Subtype: 'Image' });
  for (const key of ['Width', 'Height', 'BitsPerComponent', 'ColorSpace', 'Filter', 'DecodeParms', 'Decode', 'Intent', 'Interpolate']) {
    const value = source.get(name(key));
    if (value) dict.set(name(key), copier.copy(value));
  }
  const ref = sample.context.register(PDFRawStream.of(dict, stream.contents));
  const page = sample.addPage([w, h]);
  page.pushOperators(scale(w, h), drawObject(page.node.newXObject('Image', ref)));
  const task = pdfjs.getDocument({ data: await sample.save(), worker, isEvalSupported: false, stopAtErrors: true });
  const canvas = document.createElement('canvas');
  try {
    const imagePage = await (await task.promise).getPage(1);
    // PDF.js may report an undecodable image as a null object and render a blank page.
    const ops = await imagePage.getOperatorList();
    const index = ops.fnArray.indexOf(pdfjs.OPS.paintImageXObject);
    if (index < 0) return;
    const decoded = await new Promise<{ bitmap?: ImageBitmap } | null>(resolve =>
      imagePage.objs.get(ops.argsArray[index][0], resolve));
    if (!decoded) return;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    if (decoded.bitmap) {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(decoded.bitmap, 0, 0, w, h);
    } else {
      await imagePage.render({ canvasContext: ctx, viewport: imagePage.getViewport({ scale: 1 }) }).promise;
    }
    const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!jpeg || jpeg.type !== 'image/jpeg' || jpeg.size >= stream.contents.length) return;
    const output = source.clone();
    output.set(name('Width'), PDFNumber.of(w));
    output.set(name('Height'), PDFNumber.of(h));
    output.set(name('ColorSpace'), name('DeviceRGB'));
    output.set(name('Filter'), name('DCTDecode'));
    output.delete(name('DecodeParms'));
    output.delete(name('Decode'));
    return PDFRawStream.of(output, new Uint8Array(await jpeg.arrayBuffer()));
  } finally {
    canvas.width = canvas.height = 0;
    await task.destroy();
  }
}

export async function compressPdf(file: File, level: CompressionLevel): Promise<Blob> {
  const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  if (level !== 'basic') {
    const objects = pdf.context.enumerateIndirectObjects();
    const masks = new Set(objects.flatMap(([, obj]) => obj instanceof PDFRawStream
      ? [obj.dict.get(name('Mask')), obj.dict.get(name('SMask'))] : []));
    const images = objects.filter((entry): entry is [typeof entry[0], PDFRawStream] =>
      !masks.has(entry[0]) && entry[1] instanceof PDFRawStream && isPhoto(entry[1]));
    if (images.length) {
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      const worker = new pdfjs.PDFWorker();
      try {
        await worker.promise;
        for (const [ref, original] of images) {
          try {
            const smaller = await compressImage(original, level, pdfjs, worker);
            if (smaller) pdf.context.assign(ref, smaller);
          } catch (error) {
            console.warn('Skipped a PDF image that could not be re-encoded.', error);
          }
        }
      } finally {
        worker.destroy();
      }
    }
  }
  const bytes = await pdf.save({ addDefaultPage: false, updateFieldAppearances: false });
  return bytes.length < file.size ? new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }) : file;
}
