export function median(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error("median requires a non-empty array");
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function quantile(values, q) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error("quantile requires a non-empty array");
  }
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

export function iqr(values) {
  return quantile(values, 0.75) - quantile(values, 0.25);
}

export function mean(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error("mean requires a non-empty array");
  }
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

export function stddev(values) {
  if (values.length < 2) return 0;
  const m = mean(values);
  const variance = values.reduce((acc, v) => acc + (v - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

export function round(value, digits = 3) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function summarizeSamplesMs(samplesMs) {
  const med = median(samplesMs);
  const avg = mean(samplesMs);
  const sd = stddev(samplesMs);
  return {
    n: samplesMs.length,
    minMs: round(Math.min(...samplesMs), 4),
    medianMs: round(med, 4),
    meanMs: round(avg, 4),
    p90Ms: round(quantile(samplesMs, 0.9), 4),
    maxMs: round(Math.max(...samplesMs), 4),
    iqrMs: round(iqr(samplesMs), 4),
    cv: avg > 0 ? round(sd / avg, 4) : 0,
  };
}

/**
 * Summarize an order-balanced AB/BA comparison using lean-profile-skill's
 * convention: positive paired savings means candidate is faster than baseline.
 */
export function summarizePairedComparison(baselineNs, candidateNs) {
  if (!Array.isArray(baselineNs) || !Array.isArray(candidateNs)) {
    throw new Error("paired comparison requires arrays of nanosecond timings");
  }
  if (baselineNs.length !== candidateNs.length || baselineNs.length === 0) {
    throw new Error("baseline and candidate must have the same non-empty pass count");
  }
  const passes = baselineNs.length;
  const pairedSavingsNs = baselineNs.map((b, i) => Math.round(b - candidateNs[i]));
  const pairedReductionPct = baselineNs.map((b, i) =>
    b > 0 ? ((b - candidateNs[i]) / b) * 100 : 0,
  );
  const baselineMedianNs = median(baselineNs);
  const candidateMedianNs = median(candidateNs);
  const medianSavingsNs = Math.round(median(pairedSavingsNs));
  const medianReductionPct = median(pairedReductionPct);
  const iqrReductionPct = iqr(pairedReductionPct);
  const positivePasses = pairedSavingsNs.filter((v) => v > 0).length;
  const negativePasses = pairedSavingsNs.filter((v) => v < 0).length;
  const zeroPasses = passes - positivePasses - negativePasses;

  let verdict = "inconclusive";
  let reason = "";
  if (passes < 2 || passes % 2 !== 0) {
    verdict = "inconclusive";
    reason = "requires an even number of balanced AB/BA passes (>= 2)";
  } else if (positivePasses === passes && medianReductionPct >= 1.0) {
    verdict = "faster";
    reason = `candidate beat baseline in all ${passes}/${passes} balanced passes`;
  } else if (negativePasses === passes && medianReductionPct <= -1.0) {
    verdict = "slower";
    reason = `candidate regressed in all ${passes}/${passes} balanced passes`;
  } else if (
    positivePasses / passes >= 0.75 &&
    medianReductionPct >= 2.0 &&
    medianReductionPct > iqrReductionPct
  ) {
    verdict = "faster";
    reason = `candidate beat baseline in ${positivePasses}/${passes} passes with median > IQR`;
  } else if (
    negativePasses / passes >= 0.75 &&
    medianReductionPct <= -2.0 &&
    Math.abs(medianReductionPct) > iqrReductionPct
  ) {
    verdict = "slower";
    reason = `candidate regressed in ${negativePasses}/${passes} passes with |median| > IQR`;
  } else {
    verdict = "inconclusive";
    reason = `effect (${round(medianReductionPct, 2)}%) not separable from dispersion/order noise (IQR ${round(iqrReductionPct, 2)}%, +${positivePasses}/-${negativePasses})`;
  }

  return {
    passes,
    baselineMedianMs: round(baselineMedianNs / 1e6, 4),
    candidateMedianMs: round(candidateMedianNs / 1e6, 4),
    speedupRatio: candidateMedianNs > 0 ? round(baselineMedianNs / candidateMedianNs, 4) : null,
    paired_savings_ns: pairedSavingsNs,
    median_savings_ns: medianSavingsNs,
    median_reduction_pct: round(medianReductionPct, 3),
    iqr_reduction_pct: round(iqrReductionPct, 3),
    positivePasses,
    negativePasses,
    zeroPasses,
    verdict,
    reason,
  };
}

/**
 * Fit log-log empirical scaling exponent alpha in time ~ bytes^alpha.
 * Flags superlinearWarning when alpha > superlinearThreshold (default 1.30).
 */
export function fitScalingExponent(points, superlinearThreshold = 1.3) {
  const valid = points.filter(
    (p) => Number.isFinite(p.bytes) && p.bytes > 0 && Number.isFinite(p.medianMs) && p.medianMs > 0,
  );
  if (valid.length < 2) {
    return {
      points: valid.length,
      exponent: null,
      rSquared: null,
      superlinearWarning: false,
    };
  }
  const xs = valid.map((p) => Math.log(p.bytes));
  const ys = valid.map((p) => Math.log(p.medianMs));
  const xBar = mean(xs);
  const yBar = mean(ys);
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const dx = xs[i] - xBar;
    const dy = ys[i] - yBar;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  if (sxx === 0) {
    return {
      points: valid.length,
      exponent: null,
      rSquared: null,
      superlinearWarning: false,
    };
  }
  const slope = sxy / sxx;
  const rSquared = syy > 0 ? (sxy * sxy) / (sxx * syy) : 1;
  return {
    points: valid.length,
    exponent: round(slope, 3),
    rSquared: round(rSquared, 4),
    superlinearWarning: slope > superlinearThreshold,
  };
}

export function throughputMiBps(bytes, ms) {
  if (!Number.isFinite(bytes) || !Number.isFinite(ms) || ms <= 0) return null;
  return round(bytes / (1024 * 1024) / (ms / 1000), 3);
}
