"use client";
import { useState, useEffect, useRef } from "react";
import { useMapCenterStore } from "@/context/mapCenterStore";

interface WeatherData {
  temperature: number;
  windSpeed: number;
  description: string;
  icon: string;
}

interface UseWeatherReturn extends Partial<WeatherData> {
  loading: boolean;
  error: string | null;
}

const REFRESH_INTERVAL = 10 * 60 * 1000; // 10 minutes
const DEBOUNCE_MS = 3000; // wait 3s after last map move before fetching

export function useWeather(): UseWeatherReturn {
  const [lng, lat] = useMapCenterStore((s) => s.center);
  const [data, setData] = useState<WeatherData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const coordsRef = useRef({ lat, lng });

  useEffect(() => {
    coordsRef.current = { lat, lng };
  }, [lat, lng]);

  useEffect(() => {
    const apiKey = process.env.NEXT_PUBLIC_OPENWEATHER_API_KEY;
    if (!apiKey) {
      setError("OpenWeather API key not configured");
      setLoading(false);
      return;
    }

    let cancelled = false;

    const fetchWeather = async () => {
      const { lat: curLat, lng: curLng } = coordsRef.current;
      try {
        const url = `https://api.openweathermap.org/data/2.5/weather?lat=${curLat}&lon=${curLng}&appid=${apiKey}&units=metric`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Weather API error: ${res.status}`);
        const json = await res.json();

        if (cancelled) return;

        setData({
          temperature: Math.round(json.main.temp),
          windSpeed: Math.round(json.wind.speed * 3.6), // m/s → km/h
          description: json.weather?.[0]?.description ?? "",
          icon: json.weather?.[0]?.icon ?? "",
        });
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : "Failed to fetch weather",
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    // Debounce: wait for map to settle before fetching
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (intervalRef.current) clearInterval(intervalRef.current);

    setLoading(true);
    debounceRef.current = setTimeout(() => {
      if (cancelled) return;
      fetchWeather();
      intervalRef.current = setInterval(fetchWeather, REFRESH_INTERVAL);
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [lat, lng]);

  return {
    temperature: data?.temperature,
    windSpeed: data?.windSpeed,
    description: data?.description,
    icon: data?.icon,
    loading,
    error,
  };
}
