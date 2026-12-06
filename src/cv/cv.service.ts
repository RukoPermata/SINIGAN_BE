import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface CvAnalysisResult {
  predictedLayout: string;
  cvConfidence: number;
  source: 'external' | 'mock';
}

@Injectable()
export class CvService {
  private readonly logger = new Logger(CvService.name);
  private readonly cvServiceUrl?: string;

  constructor(private readonly configService: ConfigService) {
    const url = this.configService.get<string>('CV_SERVICE_URL')?.trim();
    this.cvServiceUrl = url ? url.replace(/\/$/, '') : undefined;
  }

  async analyzeLayout(
    imageUrl: string,
    targetLayout = 'Standard',
  ): Promise<CvAnalysisResult> {
    if (this.cvServiceUrl) {
      try {
        const response = await fetch(`${this.cvServiceUrl}/analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imageUrl, targetLayout }),
          signal: AbortSignal.timeout(5000),
        });

        if (response.ok) {
          const data = (await response.json()) as {
            predictedLayout?: string;
            cvConfidence?: number;
          };
          if (data.predictedLayout && typeof data.cvConfidence === 'number') {
            return {
              predictedLayout: data.predictedLayout,
              cvConfidence: data.cvConfidence,
              source: 'external',
            };
          }
        }
      } catch (error) {
        this.logger.warn(
          `External CV service unavailable, falling back to mock: ${String(error)}`,
        );
      }
    }

    // Deterministic mock fallback based on imageUrl hash
    const layouts = ['Standard', 'Discussion', 'Exam'];
    let hash = 0;
    for (let i = 0; i < imageUrl.length; i++) {
      hash = (hash * 31 + imageUrl.charCodeAt(i)) >>> 0;
    }
    const predictedLayout =
      hash % 5 === 0 ? layouts[hash % layouts.length] : targetLayout;
    const cvConfidence = Number((0.85 + (hash % 14) / 100).toFixed(2));

    return {
      predictedLayout,
      cvConfidence,
      source: 'mock',
    };
  }
}
