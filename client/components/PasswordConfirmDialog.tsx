import { useState } from "react";
import { AlertCircle, Lock, Eye, EyeOff, Loader } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { getApiUrl } from "@/utils/api-config";

interface PasswordConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (password?: string) => void | Promise<void>;
  title?: string;
  description?: string;
  actionName?: string;
  itemName?: string;
  destructive?: boolean;
}

export function PasswordConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
  title = "Confirm Action",
  description,
  actionName = "Delete",
  itemName,
  destructive = true,
}: PasswordConfirmDialogProps) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState("");
  const [attempts, setAttempts] = useState(0);
  const [isLocked, setIsLocked] = useState(false);
  const [lockUntil, setLockUntil] = useState<Date | null>(null);

  const MAX_ATTEMPTS = 3;
  const LOCK_DURATION_MS = 5 * 60 * 1000; // 5 minutes

  const checkLockStatus = () => {
    if (lockUntil && new Date() < lockUntil) {
      const remainingSeconds = Math.ceil((lockUntil.getTime() - Date.now()) / 1000);
      const minutes = Math.floor(remainingSeconds / 60);
      const seconds = remainingSeconds % 60;
      return `Too many failed attempts. Please wait ${minutes}:${seconds.toString().padStart(2, '0')} before trying again.`;
    }
    setIsLocked(false);
    setLockUntil(null);
    return null;
  };

  const handlePasswordChange = (value: string) => {
    setPassword(value);
    setError(""); // Clear error when user types
  };

  const handleConfirm = async () => {
    // Check if locked
    const lockMessage = checkLockStatus();
    if (lockMessage) {
      setError(lockMessage);
      setIsLocked(true);
      return;
    }

    if (!password.trim()) {
      setError("Please enter your password");
      return;
    }

    setIsVerifying(true);
    setError("");

    try {
      // Verify password with backend (trim to avoid accidental spaces)
      const response = await fetch(getApiUrl("/admin/verify-password"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ password: password.trim() }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        // Password verified - reset attempts and proceed
        const verifiedPassword = password.trim();
        setAttempts(0);
        setPassword("");
        setIsLocked(false);
        setLockUntil(null);
        onOpenChange(false);
        
        // Execute the actual delete action, passing the verified password
        await onConfirm(verifiedPassword);
      } else {
        // Wrong password - increment attempts
        const newAttempts = attempts + 1;
        setAttempts(newAttempts);

        if (newAttempts >= MAX_ATTEMPTS) {
          // Lock the dialog
          const lockTime = new Date(Date.now() + LOCK_DURATION_MS);
          setLockUntil(lockTime);
          setIsLocked(true);
          setError(
            `Too many failed attempts. Please wait 5 minutes before trying again.`
          );
        } else {
          const remaining = MAX_ATTEMPTS - newAttempts;
          setError(
            `Incorrect password. ${remaining} ${remaining === 1 ? "attempt" : "attempts"} remaining.`
          );
        }
      }
    } catch (err: any) {
      console.error("Error verifying password:", err);
      setError("Failed to verify password. Please check your connection and try again.");
    } finally {
      setIsVerifying(false);
    }
  };

  const handleCancel = () => {
    if (!isVerifying) {
      setPassword("");
      setError("");
      setAttempts(0);
      setIsLocked(false);
      setLockUntil(null);
      onOpenChange(false);
    }
  };

  const lockMessage = lockUntil ? checkLockStatus() : null;

  return (
    <Dialog open={open} onOpenChange={handleCancel}>
      <DialogContent className="sm:max-w-md rounded-xl border border-neutral-200">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className={cn(
              "w-12 h-12 rounded-full flex items-center justify-center",
              destructive 
                ? "bg-red-100 dark:bg-red-900/20" 
                : "bg-amber-100 dark:bg-amber-900/20"
            )}>
              <Lock className={cn(
                "w-6 h-6",
                destructive 
                  ? "text-red-600 dark:text-red-400" 
                  : "text-amber-600 dark:text-amber-400"
              )} />
            </div>
            <div className="flex-1">
              <DialogTitle className="text-xl font-bold text-neutral-900 dark:text-white">
                {title}
              </DialogTitle>
              <DialogDescription className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
                {description || `This action cannot be undone. Please enter your password to confirm ${actionName.toLowerCase()}.`}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {/* Warning Message */}
          {itemName && (
            <div className={cn(
              "p-3 rounded-lg border",
              destructive
                ? "bg-red-50 dark:bg-red-900/10 border-red-200 dark:border-red-800/50"
                : "bg-amber-50 dark:bg-amber-900/10 border-amber-200 dark:border-amber-800/50"
            )}>
              <div className="flex items-start gap-2">
                <AlertCircle className={cn(
                  "w-4 h-4 mt-0.5 flex-shrink-0",
                  destructive 
                    ? "text-red-600 dark:text-red-400" 
                    : "text-amber-600 dark:text-amber-400"
                )} />
                <div className="flex-1">
                  <p className={cn(
                    "text-sm font-medium",
                    destructive
                      ? "text-red-900 dark:text-red-200"
                      : "text-amber-900 dark:text-amber-200"
                  )}>
                    {destructive ? "Warning: Destructive Action" : "Confirm Action"}
                  </p>
                  <p className={cn(
                    "text-xs mt-1",
                    destructive
                      ? "text-red-700 dark:text-red-300"
                      : "text-amber-700 dark:text-amber-300"
                  )}>
                    You are about to {actionName.toLowerCase()} <strong>{itemName}</strong>. This action cannot be undone.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Password Input */}
          <div className="space-y-2">
            <Label htmlFor="confirm-password" className="text-sm font-medium">
              Enter Your Password
            </Label>
            <div className="relative">
              <Input
                id="confirm-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => handlePasswordChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isVerifying && !isLocked && password.trim()) {
                    handleConfirm();
                  }
                }}
                disabled={isVerifying || isLocked}
                placeholder="Same password you use to log in (no extra spaces)"
                className={cn(
                  "pr-10",
                  error && "border-red-500 focus:border-red-500 focus:ring-red-500/20"
                )}
                autoFocus
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                disabled={isVerifying || isLocked}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>

            {/* Error Message */}
            {error && (
              <div className="flex items-start gap-2 p-2 rounded-lg bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-800/50">
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-red-700 dark:text-red-300">{error}</p>
              </div>
            )}

            {/* Attempts Counter */}
            {attempts > 0 && attempts < MAX_ATTEMPTS && !isLocked && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {MAX_ATTEMPTS - attempts} {MAX_ATTEMPTS - attempts === 1 ? "attempt" : "attempts"} remaining
              </p>
            )}
          </div>
        </div>

        <DialogFooter className="border-t border-neutral-200 dark:border-neutral-800 pt-4">
          <Button
            variant="outline"
            onClick={handleCancel}
            disabled={isVerifying || isLocked}
            className="border-neutral-300 dark:border-neutral-700"
          >
            Cancel
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={!password.trim() || isVerifying || isLocked}
            className={cn(
              "min-w-[100px]",
              destructive
                ? "bg-red-600 hover:bg-red-700 text-white"
                : "bg-amber-600 hover:bg-amber-700 text-white"
            )}
          >
            {isVerifying ? (
              <>
                <Loader className="w-4 h-4 mr-2 animate-spin" />
                Verifying...
              </>
            ) : (
              actionName
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
