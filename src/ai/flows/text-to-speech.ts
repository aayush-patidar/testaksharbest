'use server';
/**
 * @fileOverview Converts text to speech using Google's generative AI.
 *
 * - textToSpeech - A function that takes text and returns audio data.
 */

import {ai} from '@/ai/genkit';
import {z} from 'genkit';
import wav from 'wav';

export async function textToSpeech(text: string): Promise<{media: string}> {
  return textToSpeechFlow({text});
}

const textToSpeechFlow = ai.defineFlow(
  {
    name: 'textToSpeechFlow',
    inputSchema: z.object({text: z.string()}),
    outputSchema: z.object({media: z.string()}),
  },
  async ({text}) => {
    try {
      const {media} = await ai.generate({
        model: ai.model('gemini-2.5-flash-preview-tts'),
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {voiceName: 'Algenib'},
            },
          },
        },
        prompt: text,
      });
      if (!media) {
        throw new Error('no media returned from API');
      }
      
      // Extract base64 audio data
      const base64Audio = media.url.substring(media.url.indexOf(',') + 1);
      if (!base64Audio) {
        throw new Error('Could not extract audio data from response');
      }
      
      const audioBuffer = Buffer.from(base64Audio, 'base64');
      const wavData = await toWav(audioBuffer);

      return {
        media: 'data:audio/wav;base64,' + wavData,
      };
    } catch (error) {
      console.error('Text to speech error:', error);
      throw new Error(`Failed to generate speech for text "${text}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);

async function toWav(
  pcmData: Buffer,
  channels = 1,
  rate = 24000,
  sampleWidth = 2
): Promise<string> {
  return new Promise((resolve, reject) => {
    const writer = new wav.Writer({
      channels,
      sampleRate: rate,
      bitDepth: sampleWidth * 8,
    });

    const bufs: any[] = [];
    writer.on('error', reject);
    writer.on('data', function (d) {
      bufs.push(d);
    });
    writer.on('end', function () {
      resolve(Buffer.concat(bufs).toString('base64'));
    });

    writer.write(pcmData);
    writer.end();
  });
}
