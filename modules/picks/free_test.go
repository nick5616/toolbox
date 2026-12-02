package picks

import (
	"reflect"
	"testing"
)

func freeDoc(n int) Doc {
	paths := make([]string, n)
	for i := range paths {
		paths[i] = "p" + string(rune('a'+i)) + ".jpg"
	}
	return NewDoc("Free", paths, 2)
}

func TestNormalizeRepairsOrder(t *testing.T) {
	cases := []struct {
		in, want []int
	}{
		{nil, nil},
		{[]int{}, nil},
		{[]int{2, 0, 1, 3}, []int{2, 0, 1, 3}},
		{[]int{2, 2, 9, -1, 0}, []int{2, 0, 1, 3}},
		{[]int{3}, []int{3, 0, 1, 2}},
	}
	for _, c := range cases {
		d := freeDoc(4)
		d.Order = c.in
		d.Normalize()
		if !reflect.DeepEqual(d.Order, c.want) {
			t.Errorf("Order %v -> %v, want %v", c.in, d.Order, c.want)
		}
		if err := d.Validate(); err != nil {
			t.Errorf("Order %v: %v", c.in, err)
		}
	}
}

func TestValidateRejectsBadOrderAndLabels(t *testing.T) {
	d := freeDoc(3)
	d.Order = []int{0, 0, 1}
	if d.Validate() == nil {
		t.Fatal("a repeated picture in Order passed")
	}
	bad := [][]Label{
		{{ID: "fav", Name: "Mine", Color: "red"}},
		{{ID: "Up", Name: "Up", Color: "red"}},
		{{ID: "a", Name: " ", Color: "red"}},
		{{ID: "a", Name: "A", Color: "chartreuse"}},
		{{ID: "a", Name: "A", Color: "red"}, {ID: "a", Name: "B", Color: "blue"}},
	}
	for _, ls := range bad {
		d := freeDoc(3)
		d.Labels = ls
		if d.Validate() == nil {
			t.Errorf("labels %v passed", ls)
		}
	}
	d = freeDoc(3)
	for i := 0; i <= MaxLabels; i++ {
		d.Labels = append(d.Labels, Label{ID: "l" + string(rune('a'+i)), Name: "L", Color: "gray"})
	}
	if d.Validate() == nil {
		t.Error("too many labels passed")
	}
}

func TestNormalizeDropsUnknownLabels(t *testing.T) {
	d := freeDoc(3)
	d.Labels = []Label{{ID: "album", Name: "For the album", Color: "blue"}}
	d.Items[0].Labels = []string{"album", "gone", "fav", "album"}
	d.Items[1].Labels = []string{"gone"}
	d.Normalize()
	if !reflect.DeepEqual(d.Items[0].Labels, []string{"album", "fav"}) || d.Items[1].Labels != nil {
		t.Fatalf("labels %v / %v", d.Items[0].Labels, d.Items[1].Labels)
	}
	if got := d.LabelNames(0); !reflect.DeepEqual(got, []string{"Favorite", "For the album"}) {
		t.Fatalf("LabelNames %v", got)
	}
	if err := d.Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestPickedInOrderFollowsYourOrder(t *testing.T) {
	d := freeDoc(5)
	for _, i := range []int{0, 2, 4} {
		d.Items[i].State = StatePicked
	}
	d.Rank = &Ranking{Ranked: []int{2, 0}}
	if got := d.PickedInOrder(); !reflect.DeepEqual(got, []int{2, 0, 4}) {
		t.Fatalf("by ranking: %v", got)
	}
	d.Order = []int{4, 1, 0, 3, 2}
	if got := d.PickedInOrder(); !reflect.DeepEqual(got, []int{4, 0, 2}) {
		t.Fatalf("by your order: %v", got)
	}
}
