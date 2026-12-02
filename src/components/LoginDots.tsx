import { useEffect, useRef } from "react";

export default function LoginDots() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const shell = canvas?.parentElement;
    const context = canvas?.getContext("2d");
    if (!canvas || !shell || !context) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = 0;
    let height = 0;
    let frameId = 0;
    const startedAt = performance.now();

    function draw(time: number) {
      if (!context) return;
      context.clearRect(0, 0, width, height);

      const elapsed = reducedMotion.matches ? 0 : (time - startedAt) * 0.001;
      const horizon = height * 0.58;
      const fieldHeight = height * 0.5;

      for (let row = 0; row < 12; row += 1) {
        const depth = (row + 0.5) / 12;
        const spacing = 20 + 46 * depth * depth;
        const columns = Math.ceil(width / (2 * spacing)) + 3;
        const baseY = horizon + Math.pow(depth, 1.65) * fieldHeight;
        const size = 0.9 + depth * 2;
        const opacity = 0.16 + depth * 0.34;
        context.fillStyle = `rgba(47, 111, 105, ${opacity})`;

        for (let column = -columns; column <= columns; column += 1) {
          const x = width / 2 + (column + (row % 2) * 0.5) * spacing;
          const wave =
            Math.sin(column * 0.38 + row * 0.55 - elapsed * 2.2) * (8 + depth * 24) +
            Math.sin(column * 0.16 - row * 0.4 + elapsed * 1.3) * (4 + depth * 13);
          const y = baseY + wave;
          if (y > height + size || x < -size || x > width + size) continue;
          context.fillRect(x - size / 2, y - size / 2, size, size);
        }
      }
    }

    function animate(time: number) {
      draw(time);
      frameId = window.requestAnimationFrame(animate);
    }

    function resize() {
      const bounds = shell!.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      canvas!.width = Math.round(width * pixelRatio);
      canvas!.height = Math.round(height * pixelRatio);
      context!.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      draw(performance.now());
    }

    const observer = new ResizeObserver(resize);
    observer.observe(shell);
    resize();
    if (!reducedMotion.matches) frameId = window.requestAnimationFrame(animate);

    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frameId);
    };
  }, []);

  return <canvas ref={canvasRef} className="login-dots" aria-hidden="true" />;
}
