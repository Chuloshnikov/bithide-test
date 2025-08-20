import { useState, useRef, useEffect, useCallback } from "react";
import "./App.css";

// Тип данных котировки
interface Quote {
  id: number;
  value: number;
}

// Простая реализация кучи
class MinHeap {
  private heap: number[] = [];
  size = 0;

  private parent = (i: number) => Math.floor((i - 1) / 2);
  private left = (i: number) => 2 * i + 1;
  private right = (i: number) => 2 * i + 2;

  private swap(i: number, j: number) {
    [this.heap[i], this.heap[j]] = [this.heap[j], this.heap[i]];
  }

  insert(val: number) {
    this.heap.push(val);
    this.size++;
    let i = this.size - 1;
    while (i > 0 && this.heap[this.parent(i)] > this.heap[i]) {
      this.swap(i, this.parent(i));
      i = this.parent(i);
    }
  }

  extractMin(): number {
    if (this.size <= 0) return Infinity;
    if (this.size === 1) {
      this.size--;
      return this.heap.pop()!;
    }

    const root = this.heap[0];
    this.heap[0] = this.heap[this.size - 1];
    this.heap.pop();
    this.size--;
    this.heapify(0);

    return root;
  }

  getMin() {
    return this.size > 0 ? this.heap[0] : Infinity;
  }

  private heapify(i: number) {
    const l = this.left(i);
    const r = this.right(i);
    let smallest = i;

    if (l < this.size && this.heap[l] < this.heap[smallest]) smallest = l;
    if (r < this.size && this.heap[r] < this.heap[smallest]) smallest = r;

    if (smallest !== i) {
      this.swap(i, smallest);
      this.heapify(smallest);
    }
  }
}

class MaxHeap extends MinHeap {
  insert(val: number) {
    super.insert(-val);
  }
  extractMax() {
    return -super.extractMin();
  }
  getMax() {
    return -super.getMin();
  }
}

function App() {
  const [isConnected, setIsConnected] = useState(false);
  const [stats, setStats] = useState<null | {
    mean: number;
    stdDev: number;
    median: number;
    mode: number;
    lostCount: number;
    dataCount: number;
  }>(null);
  const [calculationTime, setCalculationTime] = useState(0);

  const ws = useRef<WebSocket | null>(null);

  // Для среднего и stdDev (алгоритм Вельфорда)
  const count = useRef(0);
  const mean = useRef(0);
  const M2 = useRef(0);

  // Для медианы
  const low = useRef(new MaxHeap()); // нижняя половина
  const high = useRef(new MinHeap()); // верхняя половина

  // Для моды
  const mode = useRef<number>(0);
  const modeCount = useRef(0);
  const freq = useRef(new Map<number, number>());

  // Для потерянных котировок
  const lastId = useRef(0);
  const lostCount = useRef(0);

  const connectWebSocket = useCallback(() => {
    ws.current = new WebSocket("wss://trade.termplat.com:8800/?password=1234");

    ws.current.onopen = () => {
      setIsConnected(true);
      console.log("WebSocket connected");
    };

    ws.current.onmessage = (event: MessageEvent) => {
      try {
        const quote: Quote = JSON.parse(event.data);
        processQuote(quote);
      } catch (error) {
        console.error("Error parsing message:", error);
      }
    };

    ws.current.onerror = (error) => {
      console.error("WebSocket error:", error);
    };

    ws.current.onclose = () => {
      setIsConnected(false);
      console.log("WebSocket disconnected");
    };
  }, []);

  const processQuote = useCallback((quote: Quote) => {
    // Потерянные котировки
    if (lastId.current > 0 && quote.id > lastId.current + 1) {
      lostCount.current += quote.id - lastId.current - 1;
    }
    lastId.current = quote.id;

    // Среднее и stdDev (алгоритм Вельфорда)
    count.current++;
    const delta = quote.value - mean.current;
    mean.current += delta / count.current;
    const delta2 = quote.value - mean.current;
    M2.current += delta * delta2;

    // Медиана (через две кучи)
    if (low.current.size === 0 || quote.value < low.current.getMax()) {
      low.current.insert(quote.value);
    } else {
      high.current.insert(quote.value);
    }

    // Балансировка куч
    if (low.current.size > high.current.size + 1) {
      high.current.insert(low.current.extractMax());
    } else if (high.current.size > low.current.size) {
      low.current.insert(high.current.extractMin());
    }

    // Мода (без хранения всей карты)
    const currentCount = (freq.current.get(quote.value) || 0) + 1;
    freq.current.set(quote.value, currentCount);
    if (currentCount > modeCount.current) {
      modeCount.current = currentCount;
      mode.current = quote.value;
    }
  }, []);

  const calculateStats = useCallback(() => {
    const startTime = performance.now();

    if (count.current === 0) {
      setStats(null);
      return;
    }

    // Среднее
    const meanValue = mean.current;

    // stdDev
    const variance = count.current > 1 ? M2.current / (count.current - 1) : 0;
    const stdDev = Math.sqrt(variance);

    // Медиана
    let median: number;
    if (low.current.size === high.current.size) {
      median = (low.current.getMax() + high.current.getMin()) / 2;
    } else {
      median = low.current.getMax();
    }

    const endTime = performance.now();
    setCalculationTime(endTime - startTime);

    setStats({
      mean: meanValue,
      stdDev,
      median,
      mode: mode.current,
      lostCount: lostCount.current,
      dataCount: count.current,
    });
  }, []);

  const startConnection = () => {
    if (!isConnected) {
      // reset
      count.current = 0;
      mean.current = 0;
      M2.current = 0;
      low.current = new MaxHeap();
      high.current = new MinHeap();
      mode.current = 0;
      modeCount.current = 0;
      freq.current = new Map();
      lastId.current = 0;
      lostCount.current = 0;
      setStats(null);
      connectWebSocket();
    }
  };

  const stopConnection = () => {
    if (isConnected && ws.current) {
      ws.current.close();
    }
  };

  useEffect(() => {
    return () => {
      if (ws.current) {
        ws.current.close();
      }
    };
  }, []);

  return (
    <div className="container">
        <div className="app">
        <h1>Статистика котировок</h1>

        <div className="controls">
          <button className="button" onClick={startConnection} disabled={isConnected}>
            Старт
          </button>

          <button className="button" onClick={stopConnection} disabled={!isConnected}>
            Стоп
          </button>

          <button className="button" onClick={calculateStats} disabled={!isConnected}>
            Статистика
          </button>
        </div>

        {stats && (
          <div className="stats">
            <h2>Результаты расчетов</h2>
            <p>Среднее: {stats.mean.toFixed(4)}</p>
            <p>Стандартное отклонение: {stats.stdDev.toFixed(4)}</p>
            <p>Медиана: {stats.median.toFixed(4)}</p>
            <p>Мода: {stats.mode.toFixed(4)}</p>
            <p>Потерянные котировки: {stats.lostCount}</p>
            <p>Всего котировок: {stats.dataCount}</p>
            <p>Время расчета: {calculationTime.toFixed(2)} мс</p>
          </div>
        )}

        <div className="status">Статус: {isConnected ? "Подключено" : "Не подключено"}</div>
      </div>
    </div>
  );
}

export default App;