import React from "react";
import type { StyleProp, TextStyle } from "react-native";
import { getSearchMatchSegments } from "@reachinternational/utils";
import { Text } from "./Text";

type TextVariant = React.ComponentProps<typeof Text>["variant"];

const EMPTY_SEGMENTS: ReadonlyArray<{ text: string; isMatch: boolean }> = [];

export interface HighlightTextProps {
  text: string | null | undefined;
  query: string | undefined;
  variant?: TextVariant;
  weight?: 'normal' | 'medium' | 'semibold' | 'bold' | string;
  style?: StyleProp<TextStyle>;
  matchStyle?: StyleProp<TextStyle>;
  numberOfLines?: number;
}

/**
 * React Native text component that highlights matching search query terms.
 * Adheres to Vercel Geist design tokens: `#0070f3` blue text with zero background.
 */
export function HighlightText({
  text,
  query,
  variant = 'body',
  weight,
  style,
  matchStyle,
  numberOfLines,
}: HighlightTextProps) {
  // Fast path: no query (or nothing to match) means no segment allocation per row render.
  const hasQuery = Boolean(query && query.trim());
  const segments = hasQuery ? getSearchMatchSegments(text, query) : EMPTY_SEGMENTS;

  if (!hasQuery) {
    return (
      <Text variant={variant} weight={weight} style={style as any} numberOfLines={numberOfLines}>
        {text ?? ""}
      </Text>
    );
  }

  if (segments.length === 0) {
    return (
      <Text variant={variant} weight={weight} style={style as any} numberOfLines={numberOfLines}>
        {text ?? ""}
      </Text>
    );
  }

  return (
    <Text variant={variant} weight={weight} style={style as any} numberOfLines={numberOfLines}>
      {segments.map((seg, i) => (
        <Text
          key={i}
          variant={variant}
          weight={weight}
          style={[
            seg.isMatch ? { color: "#0070f3" } : null,
            seg.isMatch ? matchStyle : null,
          ] as any}
        >
          {seg.text}
        </Text>
      ))}
    </Text>
  );
}
