package billingexpr

import (
	"fmt"
	"math/big"
	"sort"
)

// Variables returns every referenced fact, including inactive branches.
func Variables(expression string) ([]string, error) {
	root, err := parse(expression)
	if err != nil {
		return nil, err
	}
	if err = walkCalls(root); err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	var visit func(*node)
	visit = func(n *node) {
		if n.kind == ndVar && n.ident != "true" && n.ident != "false" {
			seen[n.ident] = true
		}
		for _, child := range n.args {
			visit(child)
		}
	}
	visit(root)
	result := make([]string, 0, len(seen))
	for name := range seen {
		result = append(result, name)
	}
	sort.Strings(result)
	return result, nil
}

// EvalDecimal preserves decimal literals and uses bounded exact arithmetic.
// It is a separate engine contract; legacy float evaluation stays unchanged.
func EvalDecimal(expression string, variables map[string]string) (*big.Rat, error) {
	root, err := parse(expression)
	if err != nil {
		return nil, err
	}
	if err = walkCalls(root); err != nil {
		return nil, err
	}
	allowed := map[string]bool{}
	values := map[string]*big.Rat{}
	for name, raw := range variables {
		if len(raw) > 64 {
			return nil, fmt.Errorf("fact %s is too large", name)
		}
		value, ok := new(big.Rat).SetString(raw)
		if !ok {
			return nil, fmt.Errorf("invalid decimal fact %s", name)
		}
		allowed[name], values[name] = true, value
	}
	if err = walkVariables(root, allowed); err != nil {
		return nil, err
	}
	e := decimalEvaluator{values: values}
	return e.eval(root)
}

type decimalEvaluator struct {
	values map[string]*big.Rat
	steps  int
}

func decimalBool(value bool) *big.Rat {
	if value {
		return big.NewRat(1, 1)
	}
	return new(big.Rat)
}

func (e *decimalEvaluator) eval(n *node) (result *big.Rat, err error) {
	e.steps++
	if e.steps > MaxExprSteps {
		return nil, fmt.Errorf("decimal expression exceeds step limit")
	}
	defer func() {
		if err == nil && (result == nil || result.Num().BitLen() > 8192 || result.Denom().BitLen() > 8192) {
			result, err = nil, fmt.Errorf("decimal expression exceeds arithmetic limit")
		}
	}()
	switch n.kind {
	case ndNumber:
		value, ok := new(big.Rat).SetString(n.literal)
		if !ok {
			return nil, fmt.Errorf("invalid decimal literal")
		}
		return value, nil
	case ndVar:
		if n.ident == "true" {
			return big.NewRat(1, 1), nil
		}
		if n.ident == "false" {
			return new(big.Rat), nil
		}
		return new(big.Rat).Set(e.values[n.ident]), nil
	case ndUnary:
		value, err := e.eval(n.args[0])
		if err != nil {
			return nil, err
		}
		if n.op == "-" {
			return value.Neg(value), nil
		}
		return decimalBool(value.Sign() == 0), nil
	case ndTernary:
		value, err := e.eval(n.args[0])
		if err != nil {
			return nil, err
		}
		if value.Sign() != 0 {
			return e.eval(n.args[1])
		}
		return e.eval(n.args[2])
	case ndBinary:
		left, err := e.eval(n.args[0])
		if err != nil {
			return nil, err
		}
		right, err := e.eval(n.args[1])
		if err != nil {
			return nil, err
		}
		switch n.op {
		case "+":
			return left.Add(left, right), nil
		case "-":
			return left.Sub(left, right), nil
		case "*":
			return left.Mul(left, right), nil
		case "/", "%":
			if right.Sign() == 0 {
				return nil, fmt.Errorf("division by zero")
			}
			if n.op == "/" {
				return left.Quo(left, right), nil
			}
			quotient := new(big.Rat).Quo(left, right)
			integer := new(big.Int).Quo(quotient.Num(), quotient.Denom())
			return left.Sub(left, new(big.Rat).Mul(new(big.Rat).SetInt(integer), right)), nil
		case "<":
			return decimalBool(left.Cmp(right) < 0), nil
		case ">":
			return decimalBool(left.Cmp(right) > 0), nil
		case "<=":
			return decimalBool(left.Cmp(right) <= 0), nil
		case ">=":
			return decimalBool(left.Cmp(right) >= 0), nil
		case "==":
			return decimalBool(left.Cmp(right) == 0), nil
		case "!=":
			return decimalBool(left.Cmp(right) != 0), nil
		case "&&":
			return decimalBool(left.Sign() != 0 && right.Sign() != 0), nil
		case "||":
			return decimalBool(left.Sign() != 0 || right.Sign() != 0), nil
		}
	case ndCall:
		values := make([]*big.Rat, len(n.args))
		for i, arg := range n.args {
			value, err := e.eval(arg)
			if err != nil {
				return nil, err
			}
			values[i] = value
		}
		value := values[0]
		switch n.ident {
		case "min", "max":
			for _, candidate := range values[1:] {
				if (n.ident == "min" && candidate.Cmp(value) < 0) || (n.ident == "max" && candidate.Cmp(value) > 0) {
					value = candidate
				}
			}
			return value, nil
		case "abs":
			return value.Abs(value), nil
		case "floor", "ceil", "round":
			integer, remainder := new(big.Int), new(big.Int)
			integer.QuoRem(value.Num(), value.Denom(), remainder)
			if n.ident == "floor" && remainder.Sign() < 0 {
				integer.Sub(integer, big.NewInt(1))
			}
			if n.ident == "ceil" && remainder.Sign() > 0 {
				integer.Add(integer, big.NewInt(1))
			}
			if n.ident == "round" && new(big.Int).Lsh(new(big.Int).Abs(remainder), 1).Cmp(value.Denom()) >= 0 {
				integer.Add(integer, big.NewInt(int64(value.Sign())))
			}
			return new(big.Rat).SetInt(integer), nil
		}
	}
	return nil, fmt.Errorf("unsupported decimal expression")
}
