import {
  assessVehicleDocumentSupport,
  parseVehicleDocumentText,
  type ParsedVehicleDocument,
} from "./vehicle-document-parser";

export type OcrProgress = {
  message: string;
  progress: number;
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function mapStatus(status: string) {
  const lowered = status.toLowerCase();

  if (lowered.includes("loading")) {
    return "Loading reader";
  }

  if (lowered.includes("initializing")) {
    return "Preparing document";
  }

  if (lowered.includes("recognizing")) {
    return "Reading vehicle details";
  }

  return "Reading document";
}

async function preprocessImage(file: File) {
  return preprocessImageWithMode(file, "contrast");
}

async function preprocessImageWithMode(file: File, mode: "binary" | "contrast") {
  const bitmap = await createImageBitmap(file);
  const maxWidth = 1800;
  const scale = bitmap.width >= maxWidth ? 1 : maxWidth / bitmap.width;
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");

  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("Unable to prepare the uploaded image.");
  }

  context.drawImage(bitmap, 0, 0, width, height);
  const imageData = context.getImageData(0, 0, width, height);
  const { data } = imageData;

  for (let index = 0; index < data.length; index += 4) {
    const red = data[index] ?? 0;
    const green = data[index + 1] ?? 0;
    const blue = data[index + 2] ?? 0;

    const isMarkedUp = (red > 150 && red > green * 1.25 && red > blue * 1.25) || (green > 150 && green > red * 1.2 && green > blue * 1.2);
    if (isMarkedUp) {
      data[index] = 255;
      data[index + 1] = 255;
      data[index + 2] = 255;
      continue;
    }

    const luminance = red * 0.299 + green * 0.587 + blue * 0.114;
    const adjusted = clamp((luminance - 128) * 1.45 + 128, 0, 255);
    const finalValue = mode === "binary" ? (adjusted >= 172 ? 255 : 0) : adjusted;

    data[index] = finalValue;
    data[index + 1] = finalValue;
    data[index + 2] = finalValue;
  }

  context.putImageData(imageData, 0, 0);
  bitmap.close();

  return canvas.toDataURL("image/png");
}

function isSuspiciousDocument(document: ParsedVehicleDocument) {
  const combined = `${document.make} ${document.model} ${document.variant}`.toLowerCase();
  return (
    combined.includes("back to onemotoring") ||
    combined.includes("coe rebate for registered vehicle") ||
    combined.includes("parf coe rebate") ||
    combined.includes("registered vehicle") ||
    combined.includes("rebate enquiry") ||
    combined.includes("vehicle scheme") ||
    combined.includes("vehicle no") ||
    combined.includes("make/model") ||
    combined.includes("owner details") ||
    combined.includes("registration details")
  );
}

function needsRecoveryPass(document: ParsedVehicleDocument) {
  const variantTokens = document.variant.trim().split(/\s+/).filter(Boolean);
  return (
    document.confidenceScore < 0.75 ||
    isSuspiciousDocument(document) ||
    (Boolean(document.model) && !document.variant.trim()) ||
    (document.docType === "lta_registration" && variantTokens.length < 2)
  );
}

function isBetterDocument(nextDocument: ParsedVehicleDocument, currentDocument: ParsedVehicleDocument) {
  const currentPenalty = isSuspiciousDocument(currentDocument) ? 0.2 : 0;
  const nextPenalty = isSuspiciousDocument(nextDocument) ? 0.2 : 0;
  const currentScore = currentDocument.confidenceScore - currentPenalty;
  const nextScore = nextDocument.confidenceScore - nextPenalty;

  if (nextScore !== currentScore) {
    return nextScore > currentScore;
  }

  const nextShapeScore = [nextDocument.make, nextDocument.model, nextDocument.variant, String(nextDocument.year || ""), nextDocument.vehicleNumber]
    .filter(Boolean)
    .join("")
    .length;
  const currentShapeScore = [currentDocument.make, currentDocument.model, currentDocument.variant, String(currentDocument.year || ""), currentDocument.vehicleNumber]
    .filter(Boolean)
    .join("")
    .length;

  return nextShapeScore > currentShapeScore;
}

export async function extractVehicleDocumentFromImage(
  file: File,
  onProgress?: (progress: OcrProgress) => void,
): Promise<ParsedVehicleDocument> {
  const { PSM, recognize } = await import("tesseract.js");

  const runRecognition = async (image: string | File, progressFloor: number, progressCeiling: number) => {
    const result = await recognize(image, "eng", {
      logger: (event: { progress?: number; status: string }) => {
        onProgress?.({
          message: mapStatus(event.status),
          progress: clamp(progressFloor + (progressCeiling - progressFloor) * (event.progress ?? 0), 0, 100),
        });
      },
      preserve_interword_spaces: "1",
      tessedit_pageseg_mode: String(PSM.SINGLE_BLOCK),
    } as never);

    return result.data.text;
  };

  onProgress?.({ message: "Preparing document", progress: 8 });
  const cleanedImage = await preprocessImage(file);
  const cleanedText = await runRecognition(cleanedImage, 12, 76);
  let bestDocument = parseVehicleDocumentText(cleanedText);

  if (needsRecoveryPass(bestDocument)) {
    onProgress?.({ message: "Checking a second pass", progress: 78 });
    const binaryImage = await preprocessImageWithMode(file, "binary");
    const binaryText = await runRecognition(binaryImage, 80, 90);
    const binaryDocument = parseVehicleDocumentText(binaryText);

    if (isBetterDocument(binaryDocument, bestDocument)) {
      bestDocument = binaryDocument;
    }
  }

  if (needsRecoveryPass(bestDocument)) {
    onProgress?.({ message: "Checking a fallback pass", progress: 92 });
    const originalText = await runRecognition(file, 93, 98);
    const originalDocument = parseVehicleDocumentText(originalText);

    if (isBetterDocument(originalDocument, bestDocument)) {
      bestDocument = originalDocument;
    }
  }

  const support = assessVehicleDocumentSupport(bestDocument.rawText, bestDocument);
  if (!support.isSupported) {
    throw new Error(support.reason ?? "Use a OneMotoring or LTA document screenshot.");
  }

  onProgress?.({ message: "Applying detected details", progress: 100 });
  return bestDocument;
}
