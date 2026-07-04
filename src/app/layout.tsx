export const metadata = { title: "Paper Wiki" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body style={{ fontFamily: "sans-serif", margin: "2rem auto", maxWidth: 900 }}>
        {children}
      </body>
    </html>
  );
}
