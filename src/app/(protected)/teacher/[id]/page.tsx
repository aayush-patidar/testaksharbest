'use client';

import Link from 'next/link';
import { notFound, useParams } from 'next/navigation';
import { useDoc, useCollection, useFirestore, useMemoFirebase } from '@/firebase';
import { doc, collection, query, where, orderBy, limit } from 'firebase/firestore';
import { useMemo } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Target, Bot, Loader2 } from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Separator } from '@/components/ui/separator';
import { TeachingPlanGenerator } from '../_components/teaching-plan-generator';
import type { Student, DyslexiaRiskReport, UserProfile } from '@/lib/types';


function useStudentWithReport(studentId: string | null) {
  const firestore = useFirestore();

  const studentDocRef = useMemoFirebase(() => {
    if (!firestore || !studentId) return null;
    return doc(firestore, 'users', studentId);
  }, [firestore, studentId]);
  const { data: studentProfile, isLoading: isLoadingProfile } = useDoc<UserProfile>(studentDocRef);

  const reportQuery = useMemoFirebase(() => {
    if (!firestore || !studentId) return null;
    return query(collection(firestore, 'reports'), where('uid', '==', studentId), orderBy('createdAt', 'desc'), limit(1));
  }, [firestore, studentId]);

  const { data: reports, isLoading: isLoadingReport } = useCollection<DyslexiaRiskReport>(reportQuery);
  
  const report = useMemo(() => (reports && reports.length > 0 ? reports[0] : undefined), [reports]);

  const student = useMemo<Student | null>(() => {
    if (!studentProfile) return null;

    return {
      ...studentProfile,
      role: 'Child',
      report: report,
    };
  }, [studentProfile, report]);

  return { student, isLoading: isLoadingProfile || isLoadingReport };
}


function RiskDisplay({ score }: { score: number }) {
  let color = "text-green-600";
  let bgColor = "bg-green-100";
  let text = 'Low Risk';
  if (score > 70) {
    color = "text-red-600";
    bgColor = "bg-red-100";
    text = 'High Risk';
  } else if (score > 40) {
    color = "text-yellow-600";
    bgColor = "bg-yellow-100";
    text = 'Medium Risk';
  }
  
  return (
    <div className={`rounded-full px-4 py-2 text-center ${bgColor} ${color}`}>
        <div className="text-3xl font-bold">{score}</div>
        <div className="text-sm font-semibold">{text}</div>
    </div>
  )
}

function ReportDetails({ report }: { report: DyslexiaRiskReport }) {
    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><Target /> Dyslexia Risk Report</CardTitle>
                 <CardDescription>Generated on {report.createdAt.toDate().toLocaleDateString()}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
                    <div className="flex justify-center">
                        <RiskDisplay score={report.riskScore} />
                    </div>
                    <div className="md:col-span-2 space-y-2">
                        <p><strong>Confidence:</strong> {report.confidence}</p>
                        <p><strong>Risk Level:</strong> <Badge variant={report.riskLevel === 'High' ? 'destructive' : report.riskLevel === 'Medium' ? 'secondary' : 'default'}>{report.riskLevel}</Badge></p>
                    </div>
                </div>

                <Separator />
                
                <div>
                    <h3 className="font-semibold mb-2">Indicators</h3>
                    <div className="flex flex-wrap gap-2">
                        {report.indicators.map((indicator, i) => <Badge key={i} variant="secondary">{indicator}</Badge>)}
                    </div>
                </div>

                <div>
                    <h3 className="font-semibold mb-2">Recommendation</h3>
                    <p className="text-muted-foreground">{report.recommendation}</p>
                </div>
            </CardContent>
        </Card>
    )
}

function TeachingPlan({ student }: { student: Student }) {
    const reportString = student.report ? `Risk Score: ${student.report.riskScore}, Indicators: ${student.report.indicators.join(', ')}, Recommendation: ${student.report.recommendation}` : 'No report available.';
    
    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><Bot /> AI Teaching Plan</CardTitle>
                <CardDescription>A personalized daily checklist to support learning.</CardDescription>
            </CardHeader>
            <CardContent>
                <TeachingPlanGenerator 
                    studentName={student.name || 'the student'} 
                    dyslexiaRiskReport={reportString} 
                    learningProgress="Beginning to recognize basic phonemes but struggles with blending sounds."
                />
            </CardContent>
        </Card>
    );
}


export default function StudentProfilePage() {
  const params = useParams<{ id: string }>();
  const { student, isLoading } = useStudentWithReport(params.id);

  if (isLoading) {
    return <div className="container mx-auto py-10 flex justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  }

  if (!student) {
    notFound();
  }

  return (
    <div className="container mx-auto py-10">
      <Link href="/teacher" className="flex items-center gap-2 text-sm text-muted-foreground hover:underline mb-6">
        <ArrowLeft className="h-4 w-4" />
        Back to Dashboard
      </Link>

      <div className="flex items-center gap-4 mb-8">
        <Avatar className="h-16 w-16">
            <AvatarFallback className="text-2xl">{student.name?.charAt(0)}</AvatarFallback>
        </Avatar>
        <div>
            <h1 className="text-3xl font-bold font-headline">{student.name}</h1>
            <p className="text-muted-foreground">{student.age || 'N/A'} years old • {student.language || 'N/A'}</p>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <div>
            {student.report ? <ReportDetails report={student.report} /> : <Card><CardHeader><CardTitle>No Report Found</CardTitle></CardHeader><CardContent><p>This student has not completed a session yet.</p></CardContent></Card>}
        </div>
        <div>
            <TeachingPlan student={student} />
        </div>
      </div>
    </div>
  );
}
