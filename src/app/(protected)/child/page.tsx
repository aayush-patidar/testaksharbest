'use client';

import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { Loader2, Volume2, Mic, Check, HelpCircle, ArrowLeft, ArrowRight } from 'lucide-react';
import { useFirestore, errorEmitter, FirestorePermissionError } from '@/firebase';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { textToSpeech } from '@/ai/flows/text-to-speech';
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { indianAlphabets } from '@/lib/alphabets';

export default function ChildPage() {
  const { user } = useAuth();
  const firestore = useFirestore();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [sessionStarted, setSessionStarted] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [errors, setErrors] = useState(0);
  const [startTime, setStartTime] = useState(0);
  const [totalResponseTime, setTotalResponseTime] = useState(0);

  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);

  const [isRecording, setIsRecording] = useState(false);
  const recognitionRef = useRef<any>(null);
  
  const [eyeFocusScore, setEyeFocusScore] = useState(0.0);
  const [phonemeScore, setPhonemeScore] = useState(0.0);
  
  const videoRef = useRef<HTMLVideoElement>(null);
  const [hasCameraPermission, setHasCameraPermission] = useState(false);
  const [faceLandmarker, setFaceLandmarker] = useState<FaceLandmarker | null>(null);
  const animationFrameId = useRef<number | null>(null);
  const lastVideoTimeRef = useRef(-1);

  const [lastTranscript, setLastTranscript] = useState<{ text: string; confidence: number } | null>(null);
  const [isFaceDetected, setIsFaceDetected] = useState(false);

  const [selectedLang, setSelectedLang] = useState<string>('hi-IN');
  const [letterIndex, setLetterIndex] = useState(0);

  const alphabet = useMemo(() => {
    return indianAlphabets[selectedLang as keyof typeof indianAlphabets];
  }, [selectedLang]);

  const currentLetter = useMemo(() => {
    if (!sessionStarted || !alphabet) return '';
    return alphabet.letters[letterIndex];
  }, [sessionStarted, alphabet, letterIndex]);

  const handleFinishSession = useCallback(async () => {
    if (!user || !firestore || attempts === 0) {
        setSessionStarted(false);
        return;
    };
    setLoading(true);

    const avgLatency = attempts > 0 ? (totalResponseTime / attempts) / 1000 : 0;
    
    const sessionData = {
      uid: user.uid,
      attempts,
      errors,
      avgLatency: parseFloat(avgLatency.toFixed(2)),
      phonemeScore: parseFloat(phonemeScore.toFixed(2)),
      eyeFocusScore: parseFloat(eyeFocusScore.toFixed(2)),
    };
    
    try {
      const sessionWithTimestamp = { ...sessionData, createdAt: serverTimestamp() };
      const sessionsCollection = collection(firestore, 'sessions');
      const sessionRef = await addDoc(sessionsCollection, sessionWithTimestamp)
        .catch((serverError) => {
            errorEmitter.emit('permission-error', new FirestorePermissionError({
                path: sessionsCollection.path, operation: 'create', requestResourceData: sessionWithTimestamp,
            }));
            throw serverError;
        });

      let riskScore = 0;
      if (attempts > 0 && (sessionData.errors / attempts) > 0.5) riskScore += 30;
      if (sessionData.avgLatency > 5) riskScore += 30;
      if (sessionData.phonemeScore < 0.6) riskScore += 25;
      if (sessionData.eyeFocusScore < 0.6) riskScore += 15;
      riskScore = Math.min(100, riskScore);

      const riskLevel = riskScore >= 70 ? "High" : riskScore >= 40 ? "Medium" : "Low";
      const recommendation = riskLevel === "High" ? "Use multisensory spatial learning and phoneme isolation" : riskLevel === "Medium" ? "Reinforce phonics with visual cues" : "Continue standard progression";

      const reportData = {
        uid: user.uid,
        sessionId: sessionRef.id,
        riskScore,
        riskLevel,
        confidence: "85%",
        indicators: ["Errors", "Latency", "Speech clarity", "Attention drift"],
        recommendation,
        createdAt: serverTimestamp(),
      };
      
      const reportsCollection = collection(firestore, 'reports');
      await addDoc(reportsCollection, reportData)
        .catch(serverError => {
            errorEmitter.emit('permission-error', new FirestorePermissionError({
                path: reportsCollection.path, operation: 'create', requestResourceData: reportData,
            }));
            throw serverError;
        });
      
      toast({ title: "Session complete!", description: "Your progress has been saved." });
      setSessionStarted(false);
    } catch (error) {
      toast({ variant: 'destructive', title: "Oh no!", description: "Could not save your session. Please try again." });
    } finally {
      setLoading(false);
    }
  }, [user, firestore, attempts, errors, totalResponseTime, phonemeScore, eyeFocusScore, toast]);
  
  const handleInteraction = useCallback((isError: boolean) => {
    if (!sessionStarted) return;
    const responseTime = Date.now() - startTime;
    setTotalResponseTime(prev => prev + responseTime);
    setAttempts(prev => prev + 1);
    if (isError) {
      setErrors(prev => prev + 1);
    }
    setStartTime(Date.now());

    setLetterIndex(prevIndex => {
        if (!alphabet) return prevIndex;
        const nextIndex = prevIndex + 1;
        if (nextIndex >= alphabet.letters.length) {
            handleFinishSession();
            return prevIndex;
        }
        return nextIndex;
    });
  }, [sessionStarted, startTime, alphabet, handleFinishSession]);

  useEffect(() => {
    async function createFaceLandmarker() {
        try {
          const filesetResolver = await FilesetResolver.forVisionTasks('/wasm');
          const landmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
              baseOptions: {
                  modelAssetPath: `https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
                  delegate: 'GPU',
              },
              outputFaceBlendshapes: true,
              outputFaceLandmarks: true,
              runningMode: 'VIDEO',
              numFaces: 1,
          });
          setFaceLandmarker(landmarker);
          console.log('FaceLandmarker initialized successfully');
        } catch (error) {
          console.error('Error initializing FaceLandmarker:', error);
          // Fall back to CPU if GPU fails
          try {
            const filesetResolver = await FilesetResolver.forVisionTasks('/wasm');
            const landmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
                baseOptions: {
                    modelAssetPath: `https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
                },
                outputFaceBlendshapes: true,
                outputFaceLandmarks: true,
                runningMode: 'VIDEO',
                numFaces: 1,
            });
            setFaceLandmarker(landmarker);
            console.log('FaceLandmarker initialized with CPU fallback');
          } catch (fallbackError) {
            console.error('Failed to initialize FaceLandmarker:', fallbackError);
          }
        }
    }
    createFaceLandmarker();
  }, []);

  const predictWebcam = useCallback(() => {
    if (!faceLandmarker || !videoRef.current || !sessionStarted) {
        animationFrameId.current = requestAnimationFrame(predictWebcam);
        return;
    }

    const video = videoRef.current;
    if (video.currentTime !== lastVideoTimeRef.current) {
        lastVideoTimeRef.current = video.currentTime;
        try {
          const results = faceLandmarker.detectForVideo(video, Date.now());

          if (results.faceLandmarks && results.faceLandmarks.length > 0) {
              setIsFaceDetected(true);
              if (results.faceBlendshapes && results.faceBlendshapes.length > 0) {
                const blendshapes = results.faceBlendshapes[0].categories;
                const eyeBlinkLeft = blendshapes.find(c => c.categoryName === 'eyeBlinkLeft')?.score || 0;
                const eyeBlinkRight = blendshapes.find(c => c.categoryName === 'eyeBlinkRight')?.score || 0;
                
                const blinkScore = 1 - (eyeBlinkLeft + eyeBlinkRight);
                setEyeFocusScore(prev => Math.max(0, Math.min(1, prev * 0.95 + blinkScore * 0.05)));
              }
          } else {
              setIsFaceDetected(false);
              setEyeFocusScore(prev => Math.max(0, prev * 0.9));
          }
        } catch (error) {
          console.error('Face detection error:', error);
          setIsFaceDetected(false);
        }
    }

    animationFrameId.current = requestAnimationFrame(predictWebcam);
  }, [faceLandmarker, sessionStarted]);

  useEffect(() => {
    if (sessionStarted && faceLandmarker) {
      const getCameraPermission = async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ video: true });
          setHasCameraPermission(true);
  
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.addEventListener('loadeddata', () => {
                if (animationFrameId.current) cancelAnimationFrame(animationFrameId.current);
                predictWebcam();
            });
          }
        } catch (error) {
          console.error('Error accessing camera:', error);
          setHasCameraPermission(false);
          toast({
            variant: 'destructive',
            title: 'Camera Access Denied',
            description: 'Please enable camera permissions in your browser settings to use this app.',
          });
        }
      };
      getCameraPermission();
    } else {
        if(animationFrameId.current) cancelAnimationFrame(animationFrameId.current);
        if(videoRef.current && videoRef.current.srcObject) {
            const stream = videoRef.current.srcObject as MediaStream;
            stream.getTracks().forEach(track => track.stop());
            videoRef.current.srcObject = null;
        }
    }
    return () => {
        if(animationFrameId.current) cancelAnimationFrame(animationFrameId.current);
    }
  }, [sessionStarted, faceLandmarker, predictWebcam, toast]);

  const currentLetterRef = useRef(currentLetter);
  useEffect(() => {
    currentLetterRef.current = currentLetter;
  }, [currentLetter]);

  const handleInteractionRef = useRef(handleInteraction);
  useEffect(() => {
    handleInteractionRef.current = handleInteraction;
  }, [handleInteraction]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event: any) => {
        const result = event.results[event.results.length - 1][0];
        const currentTranscript = result.transcript;
        const confidence = result.confidence;

        setLastTranscript({ text: currentTranscript, confidence: parseFloat(confidence.toFixed(2)) });
        
        const spokenWord = currentTranscript.trim().normalize();
        const expectedWord = currentLetterRef.current.normalize();

        if (spokenWord === expectedWord) {
          toast({ title: "Correct!", description: `You said "${currentTranscript}"` });
          handleInteractionRef.current(false);
          setPhonemeScore(confidence);
        } else {
          toast({ variant: 'destructive', title: "Try Again!", description: `You said "${currentTranscript}", but the letter is "${expectedWord}"` });
          handleInteractionRef.current(true);
          setPhonemeScore(0);
        }
        setIsRecording(false);
      };

      recognition.onerror = (event: any) => {
        console.error('Speech recognition error', event.error);
        let description = 'An error occurred during speech recognition.';
        if (event.error === 'not-allowed') {
          description = 'Microphone access denied. Please enable it in your browser settings.';
        } else if (event.error === 'no-speech') {
          description = 'No speech was detected. Please try again.';
        }
        toast({
          variant: 'destructive',
          title: 'Recognition Error',
          description: description,
        });
        setIsRecording(false);
      };

      recognition.onend = () => setIsRecording(false);
    } else {
      toast({ variant: 'destructive', title: 'Not Supported', description: 'Speech recognition is not supported in your browser.' });
    }

    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.abort();
      }
    };
  }, [toast]);


  useEffect(() => {
    if (audioUrl && audioRef.current) {
      // Reset audio element to ensure fresh playback
      audioRef.current.src = audioUrl;
      audioRef.current.load();
      
      audioRef.current.play().catch(e => {
        console.error("Error playing audio", e);
        toast({ variant: 'destructive', title: 'Audio Error', description: 'Could not play audio. Check browser permissions.' });
        setIsSpeaking(false);
      });
    }
  }, [audioUrl, toast]);

  const handleHearSound = async () => {
    if(!currentLetter) return;
    setIsSpeaking(true);
    try {
        const response = await textToSpeech(currentLetter);
        if (!response || !response.media) {
            throw new Error('No audio data received from server');
        }
        console.log('Audio generated successfully:', response.media.substring(0, 50) + '...');
        setAudioUrl(response.media);
    } catch (error) {
        console.error("Error generating speech", error);
        toast({ variant: 'destructive', title: 'Oops!', description: 'Could not generate audio for the letter.' });
        setIsSpeaking(false);
    }
  };

  const handleSpeak = () => {
    if (!recognitionRef.current) {
        toast({ variant: 'destructive', title: 'Not Supported', description: 'Speech recognition is not supported in your browser.' });
        return;
    }
    if (isRecording) {
        recognitionRef.current.stop();
        setIsRecording(false);
    } else {
        setLastTranscript(null);
        recognitionRef.current.lang = selectedLang;
        setIsRecording(true);
        recognitionRef.current.start();
    }
  };

  const startSession = () => {
    setSessionStarted(true);
    setAttempts(0);
    setErrors(0);
    setTotalResponseTime(0);
    setPhonemeScore(0);
    setEyeFocusScore(0);
    setLastTranscript(null);
    setIsFaceDetected(false);
    setLetterIndex(0);
    setStartTime(Date.now());
  };

  const changeLetter = (direction: 'next' | 'prev') => {
      setLetterIndex(prev => {
          if (!alphabet) return 0;
          const newIndex = direction === 'next' ? prev + 1 : prev - 1;
          if (newIndex >= 0 && newIndex < alphabet.letters.length) {
              return newIndex;
          }
          return prev;
      })
  }

  const welcomeMessage = useMemo(() => user?.displayName ? `Hi ${user.displayName.split(' ')[0]}, I’m Mitra 👋` : "Hi there, I'm Mitra 👋", [user]);

  const avgLatency = attempts > 0 ? (totalResponseTime / attempts) / 1000 : 0;
  
  const isLastLetter = alphabet && letterIndex === alphabet.letters.length - 1;

  return (
    <div className="container mx-auto flex h-full flex-col items-center justify-center p-4">
      <div className="w-full max-w-2xl text-center">
        <h1 className="mb-8 text-3xl font-bold font-headline">{welcomeMessage}</h1>

        {!sessionStarted ? (
            <Card className="flex flex-col items-center justify-center p-8">
                <CardTitle className="mb-4 text-2xl">Ready to learn?</CardTitle>
                <CardContent className="w-full text-left">
                    <p className="text-muted-foreground text-center mb-4">Select a language to begin.</p>
                     <Select onValueChange={setSelectedLang} defaultValue={selectedLang}>
                        <SelectTrigger className="w-full">
                            <SelectValue placeholder="Select a language" />
                        </SelectTrigger>
                        <SelectContent>
                            {Object.entries(indianAlphabets).map(([code, { name }]) => (
                                <SelectItem key={code} value={code}>{name}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </CardContent>
                <CardFooter>
                    <Button size="lg" onClick={startSession}>Start Session</Button>
                </CardFooter>
            </Card>
        ) : (
            <Card className="text-center relative pt-8">
            <CardHeader>
                <CardTitle>What letter is this?</CardTitle>
                 <div className="text-muted-foreground">{alphabet?.name} ({letterIndex + 1} / {alphabet?.letters.length})</div>
            </CardHeader>
            <CardContent className="flex flex-col items-center justify-center">
                <div className="mb-8 flex h-64 w-64 items-center justify-center rounded-2xl bg-card shadow-2xl relative">
                    <Button variant="ghost" size="icon" className="absolute left-2 top-1/2 -translate-y-1/2" onClick={() => changeLetter('prev')} disabled={letterIndex === 0}><ArrowLeft /></Button>
                    <span className="text-9xl font-bold text-primary">{currentLetter}</span>
                    <Button variant="ghost" size="icon" className="absolute right-2 top-1/2 -translate-y-1/2" onClick={() => changeLetter('next')} disabled={isLastLetter}><ArrowRight /></Button>
                </div>
                <div className="grid grid-cols-2 gap-4">
                    <Button variant="outline" size="lg" onClick={handleHearSound} disabled={isSpeaking || !currentLetter}>
                        {isSpeaking ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <Volume2 className="mr-2"/>} Hear Sound
                    </Button>
                    <Button variant="outline" size="lg" onClick={handleSpeak} disabled={isSpeaking || !currentLetter}>
                        {isRecording ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <Mic className="mr-2"/>} {isRecording ? 'Listening...' : 'Speak'}
                    </Button>
                    <Button variant="secondary" size="lg" className="bg-green-100 text-green-800 hover:bg-green-200" onClick={() => handleInteraction(false)}><Check className="mr-2"/> I Got It</Button>
                    <Button variant="secondary" size="lg" className="bg-red-100 text-red-800 hover:bg-red-200" onClick={() => handleInteraction(true)}><HelpCircle className="mr-2"/> I'm Stuck</Button>
                </div>
                {lastTranscript && (
                    <div className="mt-4 text-sm text-muted-foreground">
                        Heard: "{lastTranscript.text}" (confidence: {lastTranscript.confidence})
                    </div>
                )}
            </CardContent>
            <CardFooter>
                <Button size="lg" className="w-full" onClick={handleFinishSession} disabled={loading || attempts === 0}>
                    {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin"/>}
                    Finish Session
                </Button>
            </CardFooter>
            
            <div className="absolute top-4 left-4 text-left text-xs bg-black/10 p-2 rounded-md">
                <h4 className="font-bold mb-1">Live Stats</h4>
                <p>Attempts: {attempts}</p>
                <p>Errors: {errors}</p>
                <p>Avg Latency: {avgLatency.toFixed(2)}s</p>
                <p>Phoneme: {phonemeScore.toFixed(2)}</p>
                <p>Focus: {eyeFocusScore.toFixed(2)}</p>
            </div>
            
            <div className="absolute top-4 right-4 w-32">
                <video ref={videoRef} className="w-full aspect-video rounded-md" autoPlay muted playsInline />
                {!hasCameraPermission && <Alert variant="destructive" className="mt-2 text-xs p-2"><AlertDescription>Camera access needed.</AlertDescription></Alert>}
                <div className='text-xs text-muted-foreground mt-1 text-left'>
                    <div>Face: {isFaceDetected ? '✅ Detected' : '❌ Not Detected'}</div>
                    <div>Focus: {eyeFocusScore.toFixed(2)}</div>
                </div>
            </div>
            </Card>
        )}
      </div>
      <audio 
        ref={audioRef} 
        src={audioUrl ?? undefined} 
        onEnded={() => setIsSpeaking(false)}
        onError={(e) => {
          console.error('Audio element error:', e);
          toast({ variant: 'destructive', title: 'Playback Error', description: 'Failed to play audio.' });
          setIsSpeaking(false);
        }}
        crossOrigin="anonymous"
      />
    </div>
  );
}
