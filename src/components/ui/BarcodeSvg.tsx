import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

interface BarcodeSvgProps {
  value: string;
  height?: number;
  width?: number;
  fontSize?: number;
  displayValue?: boolean;
  className?: string;
}

export function BarcodeSvg({
  value,
  height = 46,
  width = 1.6,
  fontSize = 11,
  displayValue = true,
  className = '',
}: BarcodeSvgProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || !value) return;
    try {
      const isEan13 = /^\d{13}$/.test(value);
      JsBarcode(svgRef.current, value, {
        format: isEan13 ? 'EAN13' : 'CODE128',
        height,
        width,
        fontSize,
        displayValue,
        margin: 10,
        background: '#ffffff',
        lineColor: '#000000',
      });
    } catch {
      try {
        JsBarcode(svgRef.current, value, {
          format: 'CODE128',
          height,
          width,
          fontSize,
          displayValue,
          margin: 10,
          background: '#ffffff',
          lineColor: '#000000',
        });
      } catch {
        // Invalid barcode characters ignored
      }
    }
  }, [value, height, width, fontSize, displayValue]);

  return <svg ref={svgRef} className={className} />;
}
