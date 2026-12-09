package billingexpr

import (
	"fmt"
	"math/big"
)

type decimalRange struct{ low, high *big.Rat }

// ValidateNonnegative conservatively checks every branch over host fact bounds.
// A rule that cannot be proved safe must be simplified rather than sampled once.
func ValidateNonnegative(expression string, ceilings map[string]string) error {
	root, err := parse(expression)
	if err != nil {
		return err
	}
	if err := walkCalls(root); err != nil {
		return err
	}
	var visit func(*node) (decimalRange, error)
	point := func(v *big.Rat) decimalRange { return decimalRange{new(big.Rat).Set(v), new(big.Rat).Set(v)} }
	hull := func(values ...*big.Rat) decimalRange {
		low, high := new(big.Rat).Set(values[0]), new(big.Rat).Set(values[0])
		for _, v := range values[1:] {
			if v.Cmp(low) < 0 {
				low.Set(v)
			}
			if v.Cmp(high) > 0 {
				high.Set(v)
			}
		}
		return decimalRange{low, high}
	}
	visit = func(n *node) (result decimalRange, err error) {
		defer func() {
			if err == nil && (result.low.Num().BitLen() > 8192 || result.low.Denom().BitLen() > 8192 || result.high.Num().BitLen() > 8192 || result.high.Denom().BitLen() > 8192) {
				err = fmt.Errorf("expression bounds exceed arithmetic limit")
			}
		}()
		switch n.kind {
		case ndNumber:
			v, _ := new(big.Rat).SetString(n.literal)
			return point(v), nil
		case ndVar:
			if n.ident == "true" {
				return point(big.NewRat(1, 1)), nil
			}
			if n.ident == "false" {
				return point(new(big.Rat)), nil
			}
			limit, exists := ceilings[n.ident]
			if !exists {
				return result, fmt.Errorf("unknown bounded variable %s", n.ident)
			}
			high, ok := new(big.Rat).SetString(limit)
			if !ok {
				return result, fmt.Errorf("invalid variable bound")
			}
			return decimalRange{new(big.Rat), high}, nil
		}
		args := make([]decimalRange, len(n.args))
		for i, child := range n.args {
			value, err := visit(child)
			if err != nil {
				return result, err
			}
			args[i] = value
		}
		if n.kind == ndTernary {
			return hull(args[1].low, args[1].high, args[2].low, args[2].high), nil
		}
		if n.kind == ndUnary {
			if n.op == "-" {
				return decimalRange{new(big.Rat).Neg(args[0].high), new(big.Rat).Neg(args[0].low)}, nil
			}
			return decimalRange{new(big.Rat), big.NewRat(1, 1)}, nil
		}
		if n.kind == ndBinary {
			a, b := args[0], args[1]
			switch n.op {
			case "+":
				return decimalRange{new(big.Rat).Add(a.low, b.low), new(big.Rat).Add(a.high, b.high)}, nil
			case "-":
				return decimalRange{new(big.Rat).Sub(a.low, b.high), new(big.Rat).Sub(a.high, b.low)}, nil
			case "*", "/":
				if n.op == "/" && b.low.Sign() <= 0 && b.high.Sign() >= 0 {
					return result, fmt.Errorf("an expression divisor may be zero")
				}
				values := []*big.Rat{}
				for _, x := range []*big.Rat{a.low, a.high} {
					for _, y := range []*big.Rat{b.low, b.high} {
						v := new(big.Rat)
						if n.op == "*" {
							v.Mul(x, y)
						} else {
							v.Quo(x, y)
						}
						values = append(values, v)
					}
				}
				return hull(values...), nil
			case "%":
				return result, fmt.Errorf("modulo is not supported in verified video pricing")
			default:
				return decimalRange{new(big.Rat), big.NewRat(1, 1)}, nil
			}
		}
		if n.kind == ndCall {
			if n.ident == "min" || n.ident == "max" {
				low, high := new(big.Rat).Set(args[0].low), new(big.Rat).Set(args[0].high)
				for _, a := range args[1:] {
					if (n.ident == "min" && a.low.Cmp(low) < 0) || (n.ident == "max" && a.low.Cmp(low) > 0) {
						low.Set(a.low)
					}
					if (n.ident == "min" && a.high.Cmp(high) < 0) || (n.ident == "max" && a.high.Cmp(high) > 0) {
						high.Set(a.high)
					}
				}
				return decimalRange{low, high}, nil
			}
			a := args[0]
			if n.ident == "abs" {
				v := hull(new(big.Rat).Abs(a.low), new(big.Rat).Abs(a.high))
				if a.low.Sign() <= 0 && a.high.Sign() >= 0 {
					v.low = new(big.Rat)
				}
				return v, nil
			}
			call := &node{kind: ndCall, ident: n.ident, args: []*node{{kind: ndVar, ident: "x"}}}
			low, err := (&decimalEvaluator{values: map[string]*big.Rat{"x": a.low}}).eval(call)
			if err != nil {
				return result, err
			}
			high, err := (&decimalEvaluator{values: map[string]*big.Rat{"x": a.high}}).eval(call)
			if err != nil {
				return result, err
			}
			return decimalRange{low, high}, nil
		}
		return result, fmt.Errorf("unsupported expression bound")
	}
	bounds, err := visit(root)
	if err != nil {
		return err
	}
	if bounds.low.Sign() < 0 {
		return fmt.Errorf("expression may produce a negative price; use a nonnegative template or explicit max(0, ...)")
	}
	return nil
}
