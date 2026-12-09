/// A small, closed expression language for the AI tutor's function graphs.
///
/// The tutor describes a function plot as text (`{"expr":"x^2-1"}`, see `ai_graph_spec.dart`); this
/// turns that text into something the app can evaluate at many x values. The text comes from a
/// model, so it is untrusted: there is no `eval`, no reflection and no way to reach anything but
/// arithmetic. The grammar is exactly what the prompt promises the model
/// (`apps/api/src/modules/ai/language.ts`, `GRAPH_RULE`) and anything else is rejected:
///
///   - the variable `x`, numbers (`2`, `0.5`, `.5`), the constants `pi` (or `π`) and `e`;
///   - `+ - * / ^` with the usual precedence, `^` binding right (`2^3^2` is `2^9`) and tighter
///     than a leading minus (`-x^2` is `-(x^2)`);
///   - parentheses, and the functions `sin cos tan sqrt abs ln log exp` (log is base 10), each
///     called with parentheses;
///   - implicit multiplication before `x`, a constant, a call or a bracket (`2x`, `3(x+1)`,
///     `2pi`, `x sin(x)`), because models write it even when told not to; never before a number,
///     so `x2` and `1e5` are rejected rather than guessed at.
///
/// Evaluation never throws: a value outside a function's domain (`sqrt(-1)`, `ln(0)`, `1/0`) is
/// NaN or infinite, and the graph skips it.
library;

import 'dart:math' as math;

/// Why an expression was rejected. Only for logs and tests; the student never sees it.
class AiMathExpressionException implements Exception {
  const AiMathExpressionException(this.message);
  final String message;

  @override
  String toString() => 'AiMathExpressionException: $message';
}

/// A parsed expression in one variable, `x`.
class AiMathExpression {
  AiMathExpression._(this.source, this._root);

  /// Longest expression accepted. The prompt's examples are a few characters; this leaves room
  /// for a real polynomial while keeping a hostile input cheap to reject.
  static const maxLength = 160;

  /// Deepest nesting accepted (brackets, calls, powers), so recursion stays shallow.
  static const maxDepth = 32;

  /// The text the expression was parsed from.
  final String source;
  final _Node _root;

  /// Parses [source], or throws [AiMathExpressionException] when it is not in the grammar.
  factory AiMathExpression.parse(String source) {
    if (source.trim().isEmpty) throw const AiMathExpressionException('empty expression');
    if (source.length > maxLength) throw const AiMathExpressionException('expression too long');
    final parser = _Parser(_tokenize(source));
    final root = parser.parseAll();
    return AiMathExpression._(source, root);
  }

  /// Parses [source], or returns null when it is not in the grammar.
  static AiMathExpression? tryParse(String source) {
    try {
      return AiMathExpression.parse(source);
    } on AiMathExpressionException {
      return null;
    }
  }

  /// The value at [x]. NaN or infinite where the function is undefined.
  double evaluate(double x) => _root.eval(x);
}

// --- Tokens -----------------------------------------------------------------------------------

enum _TokenKind { number, name, plus, minus, times, divide, power, open, close }

class _Token {
  const _Token(this.kind, [this.text = '', this.value = 0]);
  final _TokenKind kind;
  final String text;
  final double value;
}

const _functions = <String, double Function(double)>{
  'sin': math.sin,
  'cos': math.cos,
  'tan': math.tan,
  'sqrt': math.sqrt,
  'abs': _abs,
  'ln': math.log,
  'log': _log10,
  'exp': math.exp,
};

double _abs(double value) => value.abs();
double _log10(double value) => math.log(value) / math.ln10;

const _constants = <String, double>{'pi': math.pi, 'π': math.pi, 'e': math.e};

bool _isDigit(int c) => c >= 0x30 && c <= 0x39;
bool _isLetter(int c) => (c >= 0x61 && c <= 0x7A) || (c >= 0x41 && c <= 0x5A);

List<_Token> _tokenize(String source) {
  final tokens = <_Token>[];
  var i = 0;
  while (i < source.length) {
    final c = source.codeUnitAt(i);
    final char = source[i];
    if (char == ' ' || char == '\t') {
      i++;
    } else if (_isDigit(c) || char == '.') {
      final start = i;
      while (i < source.length && (_isDigit(source.codeUnitAt(i)) || source[i] == '.')) {
        i++;
      }
      final text = source.substring(start, i);
      final value = double.tryParse(text);
      if (value == null || !value.isFinite) {
        throw AiMathExpressionException('bad number "$text"');
      }
      tokens.add(_Token(_TokenKind.number, text, value));
    } else if (_isLetter(c)) {
      final start = i;
      while (i < source.length && _isLetter(source.codeUnitAt(i))) {
        i++;
      }
      tokens.add(_Token(_TokenKind.name, source.substring(start, i).toLowerCase()));
    } else if (char == 'π') {
      tokens.add(const _Token(_TokenKind.name, 'π'));
      i++;
    } else {
      final kind = switch (char) {
        '+' => _TokenKind.plus,
        '-' || '−' => _TokenKind.minus,
        '*' || '×' || '·' => _TokenKind.times,
        '/' || '÷' => _TokenKind.divide,
        '^' => _TokenKind.power,
        '(' => _TokenKind.open,
        ')' => _TokenKind.close,
        _ => throw AiMathExpressionException('unexpected "$char"'),
      };
      tokens.add(_Token(kind, char));
      i++;
    }
  }
  return tokens;
}

// --- Parser -----------------------------------------------------------------------------------

abstract class _Node {
  double eval(double x);
}

class _Number extends _Node {
  _Number(this.value);
  final double value;
  @override
  double eval(double x) => value;
}

class _Variable extends _Node {
  @override
  double eval(double x) => x;
}

class _Negate extends _Node {
  _Negate(this.operand);
  final _Node operand;
  @override
  double eval(double x) => -operand.eval(x);
}

class _Binary extends _Node {
  _Binary(this.kind, this.left, this.right);
  final _TokenKind kind;
  final _Node left;
  final _Node right;

  @override
  double eval(double x) {
    final a = left.eval(x);
    final b = right.eval(x);
    return switch (kind) {
      _TokenKind.plus => a + b,
      _TokenKind.minus => a - b,
      _TokenKind.times => a * b,
      _TokenKind.divide => a / b,
      _TokenKind.power => _power(a, b),
      _ => double.nan,
    };
  }

  /// `math.pow` answers a negative base with a fractional exponent with NaN, which is right for
  /// `(-8)^0.5` but would also hide `x^(1/3)` left of zero; an odd root of a negative is real.
  static double _power(double base, double exponent) {
    if (base < 0 && exponent.isFinite && exponent != exponent.roundToDouble()) {
      final reciprocal = 1 / exponent;
      final odd = reciprocal.roundToDouble();
      if ((reciprocal - odd).abs() < 1e-9 && odd.toInt().isOdd) {
        return -math.pow(-base, exponent).toDouble();
      }
    }
    return math.pow(base, exponent).toDouble();
  }
}

class _Call extends _Node {
  _Call(this.function, this.argument);
  final double Function(double) function;
  final _Node argument;
  @override
  double eval(double x) => function(argument.eval(x));
}

class _Parser {
  _Parser(this._tokens);

  final List<_Token> _tokens;
  var _position = 0;
  var _depth = 0;

  _Token? get _peek => _position < _tokens.length ? _tokens[_position] : null;

  _Node parseAll() {
    final node = _expression();
    if (_peek != null) throw AiMathExpressionException('unexpected "${_peek!.text}"');
    return node;
  }

  void _enter() {
    if (++_depth > AiMathExpression.maxDepth) {
      throw const AiMathExpressionException('expression nested too deeply');
    }
  }

  // expression := term (("+" | "-") term)*
  _Node _expression() {
    _enter();
    var node = _term();
    while (_peek?.kind == _TokenKind.plus || _peek?.kind == _TokenKind.minus) {
      final kind = _tokens[_position++].kind;
      node = _Binary(kind, node, _term());
    }
    _depth--;
    return node;
  }

  // term := unary (("*" | "/") unary | implicit unary)*
  _Node _term() {
    var node = _unary();
    while (true) {
      final next = _peek;
      if (next == null) break;
      if (next.kind == _TokenKind.times || next.kind == _TokenKind.divide) {
        _position++;
        node = _Binary(next.kind, node, _unary());
      } else if (next.kind == _TokenKind.name || next.kind == _TokenKind.open) {
        // Implicit multiplication: "2x", "3(x+1)", "x sin(x)". Never before a number: "x2" and
        // "2 3" are ambiguous, and "1e5" must not quietly become 1·e·5.
        node = _Binary(_TokenKind.times, node, _power());
      } else {
        break;
      }
    }
    return node;
  }

  // unary := ("-" | "+") unary | power
  _Node _unary() {
    final next = _peek;
    if (next?.kind == _TokenKind.minus || next?.kind == _TokenKind.plus) {
      _position++;
      _enter();
      final operand = _unary();
      _depth--;
      return next!.kind == _TokenKind.minus ? _Negate(operand) : operand;
    }
    return _power();
  }

  // power := primary ("^" unary)?   -- right-associative, through unary
  _Node _power() {
    final base = _primary();
    if (_peek?.kind == _TokenKind.power) {
      _position++;
      _enter();
      final exponent = _unary();
      _depth--;
      return _Binary(_TokenKind.power, base, exponent);
    }
    return base;
  }

  // primary := number | "x" | constant | function "(" expression ")" | "(" expression ")"
  _Node _primary() {
    final token = _peek;
    if (token == null) throw const AiMathExpressionException('expression ends too early');
    _position++;
    switch (token.kind) {
      case _TokenKind.number:
        return _Number(token.value);
      case _TokenKind.open:
        final inner = _expression();
        _expect(_TokenKind.close);
        return inner;
      case _TokenKind.name:
        if (token.text == 'x') return _Variable();
        final constant = _constants[token.text];
        if (constant != null) return _Number(constant);
        final function = _functions[token.text];
        if (function == null) throw AiMathExpressionException('unknown name "${token.text}"');
        _expect(_TokenKind.open);
        final argument = _expression();
        _expect(_TokenKind.close);
        return _Call(function, argument);
      default:
        throw AiMathExpressionException('unexpected "${token.text}"');
    }
  }

  void _expect(_TokenKind kind) {
    if (_peek?.kind != kind) throw const AiMathExpressionException('missing bracket');
    _position++;
  }
}
