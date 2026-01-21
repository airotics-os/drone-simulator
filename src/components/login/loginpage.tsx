"use client";

import { useState, useEffect } from "react";
import { useUser } from "@/context/UserContext";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { 
  Sparkles, 
  Eye, 
  EyeOff, 
  Loader2, 
  Lock, 
  ShieldCheck, 
  Cpu, 
  Terminal 
} from "lucide-react";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [bootSequence, setBootSequence] = useState<string[]>([]);
  const { login } = useUser();
  const router = useRouter();

  // Simulated Boot Sequence
  useEffect(() => {
    const sequence = [
      "INITIALIZING SECURE CONNECTION...",
      "ESTABLISHING HANDSHAKE...",
      "VERIFYING INTEGRITY...",
      "ACCESS GRANTED."
    ];
    let i = 0;
    const interval = setInterval(() => {
      if (i < sequence.length) {
        setBootSequence(prev => [...prev, sequence[i]]);
        i++;
      } else {
        clearInterval(interval);
      }
    }, 800);
    return () => clearInterval(interval);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");

    // Simulate network delay for "Authentication"
    await new Promise((resolve) => setTimeout(resolve, 1500));

    // Simple mock validation
    if (email === "demo@drone.com" && password === "demo123") {
      await login(email, password);
      router.push("/dashboard");
    } else {
      setError("ACCESS DENIED: Invalid Credentials");
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 relative overflow-hidden bg-background">
      
      {/* Background Effects */}
      <div className="absolute inset-0 z-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(rgba(6,182,212,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(6,182,212,0.02)_1px,transparent_1px)] bg-[size:40px_40px]" />
        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent animate-scan" />
      </div>

      <div className="max-w-md w-full relative z-10">
        {/* Terminal Boot Log */}
        <div className="mb-6 font-mono text-[10px] text-primary/60 space-y-1 h-16 pointer-events-none select-none">
          {bootSequence.map((log, idx) => (
             <div key={idx} className="animate-in fade-in slide-in-from-left-2 duration-300">
                <span className="text-primary mr-2">{">"}</span>{log}
             </div>
          ))}
          {bootSequence.length === 4 && <div className="animate-pulse">_</div>}
        </div>

        <Card className="glass-panel border-primary/20 shadow-[0_0_50px_-12px_rgba(6,182,212,0.25)] relative overflow-hidden">
          {/* Scanning Bar Animation */}
          {loading && (
             <div className="absolute top-0 left-0 w-full h-1 bg-primary animate-pulse z-20 shadow-[0_0_10px_#06b6d4]" />
          )}

          <CardHeader className="text-center space-y-4 pb-6 pt-8 border-b border-border/50 bg-black/20">
            <div className="mx-auto w-16 h-16 border border-primary/50 bg-primary/10 rounded-sm flex items-center justify-center relative group">
              <div className="absolute inset-0 bg-primary/20 blur-lg rounded-sm opacity-50 animate-pulse" />
              <ShieldCheck className="w-8 h-8 text-primary relative z-10" />
              
              {/* Corner Accents */}
              <div className="absolute top-0 left-0 w-1.5 h-1.5 border-t border-l border-primary" />
              <div className="absolute top-0 right-0 w-1.5 h-1.5 border-t border-r border-primary" />
              <div className="absolute bottom-0 left-0 w-1.5 h-1.5 border-b border-l border-primary" />
              <div className="absolute bottom-0 right-0 w-1.5 h-1.5 border-b border-r border-primary" />
            </div>
            
            <div className="space-y-1">
              <CardTitle className="text-2xl font-bold font-mono tracking-wider text-foreground uppercase">
                Drone<span className="text-primary">OS</span>
              </CardTitle>
              <CardDescription className="text-muted-foreground font-mono text-xs tracking-[0.2em] uppercase">
                Secure Access Terminal
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="pt-8 pb-8 px-8">
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-xs font-mono uppercase text-muted-foreground flex items-center gap-2">
                   <Terminal className="w-3 h-3" /> Identity
                </Label>
                <div className="relative group">
                  <Input
                    id="email"
                    type="email"
                    placeholder="ENTER ID..."
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="font-mono bg-black/20 border-white/10 focus:border-primary/50 focus:ring-primary/20 h-10 transition-all pl-10 tracking-wider text-sm placeholder:text-muted-foreground/30"
                  />
                  <div className="absolute left-3 top-1/2 -translate-y-1/2 w-1 h-3 bg-primary/50 group-focus-within:bg-primary transition-colors" />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password" className="text-xs font-mono uppercase text-muted-foreground flex items-center gap-2">
                     <Lock className="w-3 h-3" /> Passcode
                  </Label>
                </div>
                <div className="relative group">
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="font-mono bg-black/20 border-white/10 focus:border-primary/50 focus:ring-primary/20 h-10 pl-10 tracking-widest text-sm placeholder:text-muted-foreground/30"
                  />
                  <div className="absolute left-3 top-1/2 -translate-y-1/2 w-1 h-3 bg-primary/50 group-focus-within:bg-primary transition-colors" />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary transition-colors"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <div className="p-3 bg-destructive/10 border border-destructive/20 rounded-sm flex items-start gap-2 animate-shake">
                  <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                  <p className="text-xs font-mono text-destructive">{error}</p>
                </div>
              )}

              <Button 
                type="submit" 
                className="w-full bg-primary/90 hover:bg-primary text-primary-foreground font-mono uppercase tracking-widest h-11 relative overflow-hidden group tech-border"
                disabled={loading}
              >
                {loading ? (
                  <div className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Authenticating...
                  </div>
                ) : (
                  <span className="relative z-10 flex items-center justify-center gap-2">
                    Initiate Session <Cpu className="w-4 h-4" />
                  </span>
                )}
                {/* Button Hover Scan Effect */}
                <div className="absolute inset-0 bg-white/10 translate-y-full group-hover:translate-y-0 transition-transform duration-300" />
              </Button>
            </form>

            <div className="mt-6 pt-6 border-t border-white/5 text-center">
               <div className="text-[10px] text-muted-foreground font-mono">
                  <span className="text-primary">STATUS:</span> OPERATIONAL
                  <span className="mx-2 text-white/10">|</span>
                  <span className="text-primary">LATENCY:</span> 12ms
               </div>
            </div>
            
             {/* Demo Credentials Hint (Visible for ease of use) */}
             <div className="mt-4 text-center">
                 <p className="text-[10px] text-muted-foreground/40 font-mono">
                    HINT: demo@drone.com / demo123 (Auto-fill: <button onClick={() => { setEmail('demo@drone.com'); setPassword('demo123') }} className="text-primary/50 hover:text-primary underline">Inject</button>)
                 </p>
             </div>
          </CardContent>
        </Card>
      </div>

       {/* Footer Branding */}
       <div className="absolute bottom-4 left-4 text-[10px] font-mono text-muted-foreground/40">
          PROPRIETARY SYSTEM // UNAUTHORIZED ACCESS IS A FELONY
       </div>
    </div>
  );
}

function AlertTriangle({ className }: { className: string }) {
   return (
      <svg className={className} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
         <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path>
         <path d="M12 9v4"></path>
         <path d="M12 17h.01"></path>
      </svg>
   )
}
