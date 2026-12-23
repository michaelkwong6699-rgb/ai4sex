/** 演示站:验证码不发邮件,直接显示在这里(只有服务器开了演示模式才会出现) */
export function DemoCodeNote({ code }: { code: string }) {
  return (
    <p className="rounded-lg bg-amber-500/15 p-2 text-sm text-amber-200" data-testid="demo-code">
      演示站 Demo:验证码 <span className="font-mono font-semibold">{code}</span>(已自动填入 / filled in for you)
    </p>
  );
}
